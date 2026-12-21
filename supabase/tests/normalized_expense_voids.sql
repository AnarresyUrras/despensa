-- Isolated, fictional records. The fixture rolls back.
BEGIN;
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  peer_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  loc text := 'loc-'||gen_random_uuid();
  other_loc text := 'loc-'||gen_random_uuid();
  product text := 'product-'||gen_random_uuid();
  stock_id text := 'stock-'||gen_random_uuid();
  other_id text := 'stock-'||gen_random_uuid();
  before_stock jsonb;
  other_stock jsonb;
  purchase jsonb;
  second_purchase jsonb;
  payload jsonb;
  receipt jsonb;
BEGIN
  INSERT INTO auth.users(id,aud,role,email)
    VALUES(owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
          (peer_id,'authenticated','authenticated',peer_id||'@example.invalid'),
          (outsider_id,'authenticated','authenticated',outsider_id||'@example.invalid');
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(hid,'Isolated accounting test',upper(substr(replace(hid::text,'-',''),1,10)),owner_id);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,owner_id,'owner'),(hid,peer_id,'member');
  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  before_stock := jsonb_build_object('id',stock_id,'productId',product,'locationId',loc,
    'closed',5,'opened',1,'openedRemaining',50,'min',2);
  other_stock := before_stock||jsonb_build_object('id',other_id,'locationId',other_loc);
  purchase := jsonb_build_object('id','fixture-purchase','date','2026-03-16','store','Andere',
    'description','Fictional beans receipt','currency','EUR','totalCents',123,'couponCents',0,'retailerId',NULL,
    'lines',jsonb_build_array(jsonb_build_object('id','fixture-line','description','Fictional beans',
      'productId',product,'locationId',loc,'packSize',100,'packUnit','g','packageCount',2,
      'amountCents',123,'onOffer',false)));
  second_purchase := purchase||'{"id":"fixture-purchase-2","totalCents":200}'::jsonb||
    jsonb_build_object('lines',jsonb_build_array((purchase->'lines'->0)||'{"amountCents":200}'::jsonb));
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,loc,'location',jsonb_build_object('id',loc,'type','cabinet','number',1,'customName',NULL)),
    (hid,other_loc,'location',jsonb_build_object('id',other_loc,'type','refrigerator','customName',NULL)),
    (hid,product,'product',jsonb_build_object('id',product,'name','Fixture beans','ean','','categoryId',NULL,
      'defaultLocationId',loc,'stockUnit','cans','packSize',100,'packUnit','g')),
    (hid,stock_id,'stock',before_stock),(hid,other_id,'stock',other_stock),
    (hid,purchase->>'id','purchase',purchase),(hid,second_purchase->>'id','purchase',second_purchase);
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;

  payload := jsonb_build_object('id',purchase->>'id','expected',purchase,'stockAdjustments',
    jsonb_build_array(jsonb_build_object('expected',before_stock,'closed',3)));
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.void_normalized_expense(hid,gen_random_uuid(),
      jsonb_set(payload,'{stockAdjustments,0,expected}',before_stock||'{"closed":6}'::jsonb));
    RAISE EXCEPTION 'Stale stock count was accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.void_normalized_expense(hid,gen_random_uuid(),payload||jsonb_build_object('stockAdjustments',
      (payload->'stockAdjustments')||jsonb_build_array(jsonb_build_object('expected',other_stock,'closed',3))));
    RAISE EXCEPTION 'Unrelated stock placement was accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id=stock_id) IS DISTINCT FROM before_stock
    OR EXISTS(SELECT 1 FROM public.normalized_expense_voids WHERE household_id=hid) THEN
    RAISE EXCEPTION 'Failed correction applied partially';
  END IF;
  PERFORM public.void_normalized_expense(hid,gen_random_uuid(),jsonb_build_object(
    'id',second_purchase->>'id','expected',second_purchase,'stockAdjustments','[]'::jsonb));
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id=stock_id) IS DISTINCT FROM before_stock THEN
    RAISE EXCEPTION 'Accounting-only correction changed stock';
  END IF;
  RESET ROLE;
  IF public._storage_v2_purchase_reference(hid,product,NULL,'g',200) IS DISTINCT FROM 123::bigint THEN
    RAISE EXCEPTION 'Voided receipt still appears in price reference';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  SET LOCAL ROLE authenticated;
  receipt := public.void_normalized_expense(hid,op,payload);
  IF jsonb_array_length(receipt->'records')<>3
    OR public.void_normalized_expense(hid,op,payload) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=stock_id) IS DISTINCT FROM before_stock||'{"closed":3}'::jsonb
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=other_id) IS DISTINCT FROM other_stock
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=purchase->>'id') IS DISTINCT FROM purchase
    OR (SELECT data->'qty' FROM public.household_items WHERE household_id=hid AND id='expense-void:'||op||':1') IS DISTINCT FROM '2'::jsonb THEN
    RAISE EXCEPTION 'Correction did not preserve records or apply exactly one stock adjustment';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  BEGIN
    PERFORM public.void_normalized_expense(hid,gen_random_uuid(),payload);
    RAISE EXCEPTION 'An outsider corrected a purchase';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;
  IF EXISTS(SELECT 1 FROM public.normalized_expense_voids WHERE household_id=hid) THEN
    RAISE EXCEPTION 'Outsider can read expense voids';
  END IF;
  RESET ROLE;
  RAISE NOTICE 'PASS: v2 purchase corrections preserve originals and reconcile stock atomically';
END;
$test$;
ROLLBACK;
