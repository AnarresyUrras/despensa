-- Disposable DB only: fictional households and rows rolled back.
BEGIN;
DO $test$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_household uuid := gen_random_uuid();
  loc text := 'loc-'||gen_random_uuid();
  op uuid := gen_random_uuid();
  frozen_op uuid := gen_random_uuid();
  req jsonb := jsonb_build_object('name','Fixture rice','ean','12345678','locationId',loc,'freezerLayoutId',NULL,
    'freezerBoxId',NULL,'stockUnit','bags','packSize',400,'packUnit','g','closed',2,'opened',1,
    'openedRemaining',120,'remainingEstimated',true,'min',1,'expiry','2027-01-02');
  r jsonb;
  s jsonb;
  p jsonb;
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by)
    SELECT id,'Fictional manual stock',upper(substr(replace(id::text,'-',''),1,10)),actor
    FROM unnest(ARRAY[hid,other_household]) AS x(id);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'freezer-layout:a','freezer_layout','{"id":"freezer-layout:a","name":"Fixture TK","levels":1,"rows":1,"columns":1,"compartments":[{"id":"freezer-box:a","name":"Box A","level":0,"row":0,"column":0}]}'),
    (other_household,'freezer-layout:b','freezer_layout','{"id":"freezer-layout:b","name":"Other TK","levels":1,"rows":1,"columns":1,"compartments":[{"id":"freezer-box:b","name":"Box B","level":0,"row":0,"column":0}]}');
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  IF has_function_privilege('anon','public.create_normalized_manual_stock(uuid,uuid,jsonb)','EXECUTE') OR
    has_function_privilege('service_role','public.create_normalized_manual_stock(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected grants';
  END IF;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.create_normalized_manual_stock(hid,op,req);
    RAISE EXCEPTION 'v1 accepted new operation';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
  RESET ROLE;
  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,loc,'location',jsonb_build_object('id',loc,'type','custom','customName','Vorrat'));
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;

  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.create_normalized_manual_stock(other_household,op,req);
    RAISE EXCEPTION 'Non-member accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.create_normalized_manual_stock(hid,gen_random_uuid(),req||'{"openedRemaining":401}');
    RAISE EXCEPTION 'Remainder larger than capacity accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  BEGIN
    PERFORM public.create_normalized_manual_stock(hid,gen_random_uuid(),req||
      '{"locationId":null,"freezerLayoutId":"freezer-layout:b","freezerBoxId":"freezer-box:b"}');
    RAISE EXCEPTION 'Cross-household box accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  r := public.create_normalized_manual_stock(hid,op,req);
  IF r->'replayed' IS DISTINCT FROM 'false' OR jsonb_array_length(r->'records')<>3 OR
    public.create_normalized_manual_stock(hid,op,req) IS DISTINCT FROM r||'{"replayed":true}' THEN
    RAISE EXCEPTION 'Wrong create receipt or replay';
  END IF;
  SELECT data INTO STRICT s FROM public.household_items WHERE household_id=hid AND id='stock-'||op;
  SELECT data INTO STRICT p FROM public.household_items WHERE household_id=hid AND id='product-'||op;
  IF NOT s @> jsonb_build_object('productId','product-'||op,'locationId',loc,'closed',2,'opened',1,
      'openedRemaining',120,'remainingEstimated',true,'min',1,'expiry','2027-01-02')
    OR s ?| ARRAY['name','ean','packSize','stockUnit']
    OR NOT p @> jsonb_build_object('name','Fixture rice','ean','12345678','defaultLocationId',loc,'packSize',400,'packUnit','g') THEN
    RAISE EXCEPTION 'Manual stock data not retained canonically';
  END IF;
  BEGIN
    PERFORM public.create_normalized_manual_stock(hid,op,req||'{"closed":3}');
    RAISE EXCEPTION 'Conflicting replay accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  BEGIN
    PERFORM public.create_normalized_manual_stock(hid,gen_random_uuid(),req||'{"name":"Someone else"}');
    RAISE EXCEPTION 'Duplicate barcode accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  s := public.create_normalized_manual_stock(hid,frozen_op,req||
    '{"name":"Fixture peas","ean":"","locationId":null,"freezerLayoutId":"freezer-layout:a","freezerBoxId":"freezer-box:a",
      "closed":0,"opened":0,"openedRemaining":null,"remainingEstimated":false}');
  IF s->>'freezerBoxId' IS DISTINCT FROM 'freezer-box:a' OR jsonb_array_length(s->'records')<>3 OR
    NOT EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid AND kind='stock' AND id='stock-'||frozen_op
      AND data @> jsonb_build_object('closed',0,'opened',0,'locationId',s->>'locationId','freezerBoxId','freezer-box:a')) THEN
    RAISE EXCEPTION 'Frozen manual stock not created with its selected box';
  END IF;
  IF (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='stock')<>2 OR
    (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log')<>1 OR
    EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid AND kind='purchase') THEN
    RAISE EXCEPTION 'Unexpected stock, purchase or movement rows';
  END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.inventory_operations WHERE household_id=hid)<>2 OR
    EXISTS (SELECT 1 FROM public.household_storage_v2_transactions WHERE household_id=hid) THEN
    RAISE EXCEPTION 'Lost idempotency ledger or orphan marker';
  END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: v2 manual stock preserves quantities, isolates households and replays without a purchase' AS result;
