-- Disposable DB only: fictional rows and accounts, all changes rolled back.
BEGIN;
DO $test$
DECLARE
  actor uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  product_id text := 'product-'||gen_random_uuid();
  first_loc text := 'loc-'||gen_random_uuid();
  second_loc text := 'loc-'||gen_random_uuid();
  freezer_loc text := 'loc-'||gen_random_uuid();
  existing jsonb := jsonb_build_object('id','fixture-existing','productId',product_id,'locationId',first_loc,
    'closed',5,'opened',0,'openedRemaining',null,'min',0);
  item jsonb := jsonb_build_object('id',product_id,'name','Fixture rice','ean','','categoryId',null,
    'defaultLocationId',first_loc,'stockUnit','bags','packSize',400,'packUnit','g');
  request jsonb := jsonb_build_object('productId',product_id,'locationId',second_loc,
    'stockUnit','bags','packSize',400,'packUnit','g','closed',2,'opened',1,'openedRemaining',200,
    'remainingEstimated',true,'min',1,'expiry','2027-01-02');
  actual jsonb;
BEGIN
  INSERT INTO auth.users(id,aud,role,email)
    VALUES(actor,'authenticated','authenticated',actor||'@example.invalid'),
          (outsider,'authenticated','authenticated',outsider||'@example.invalid');
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(hid,'Existing stock fictional test',upper(substr(replace(hid::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.create_existing_normalized_stock(hid,op,request);
    RAISE EXCEPTION 'Existing-product placement ran in a v1 household';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
  RESET ROLE;

  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,first_loc,'location',jsonb_build_object('id',first_loc,'type','custom','customName','Pantry')),
    (hid,second_loc,'location',jsonb_build_object('id',second_loc,'type','custom','customName','Cellar')),
    (hid,freezer_loc,'location',jsonb_build_object('id',freezer_loc,'type','custom','customName','Gefrierschrank')),
    (hid,product_id,'product',item),(hid,'fixture-existing','stock',existing);
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;

  PERFORM set_config('request.jwt.claim.sub',outsider::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.create_existing_normalized_stock(hid,op,request);
    RAISE EXCEPTION 'Existing-product placement ran for an outsider';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  BEGIN
    PERFORM public.create_existing_normalized_stock(hid,op,request||'{"packSize":500}'::jsonb);
    RAISE EXCEPTION 'Stale package metadata accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.create_existing_normalized_stock(hid,op,request||jsonb_build_object('locationId',freezer_loc));
    RAISE EXCEPTION 'Bare freezer placement accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  actual := public.create_existing_normalized_stock(hid,op,request);
  IF actual->>'stockId' IS DISTINCT FROM 'stock-'||op OR actual->>'productId' IS DISTINCT FROM product_id
    OR actual->>'locationId' IS DISTINCT FROM second_loc OR jsonb_array_length(actual->'records')<>2
    OR public.create_existing_normalized_stock(hid,op,request) IS DISTINCT FROM actual||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Incorrect receipt or replay';
  END IF;
  BEGIN
    PERFORM public.create_existing_normalized_stock(hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Duplicate existing-product placement accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  RESET ROLE;
  IF (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='product')<>1
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=product_id) IS DISTINCT FROM item
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id='fixture-existing') IS DISTINCT FROM existing
    OR NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id='stock-'||op AND
      data @> jsonb_build_object('productId',product_id,'locationId',second_loc,'openedRemaining',200,'closed',2,'min',1))
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log')<>1
    OR NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id='op:'||op AND
      data @> '{"qty":3,"type":"in","location":"Cellar","scope":"stock"}')
    OR EXISTS(SELECT 1 FROM public.household_storage_v2_transactions WHERE household_id=hid)
    OR has_function_privilege('anon','public.create_existing_normalized_stock(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Placement changed protected data or left an invalid ledger';
  END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: existing normalized product stock placement' AS result;
