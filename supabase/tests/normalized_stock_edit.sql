-- Disposable DB only: fictional households and rows rolled back.
BEGIN;
DO $test$
DECLARE
  actor uuid;
  peer uuid;
  hid uuid := gen_random_uuid();
  other_household uuid := gen_random_uuid();
  loc text := 'loc-'||gen_random_uuid();
  prod text := 'product-'||gen_random_uuid();
  op uuid := gen_random_uuid();
  consume_op uuid := gen_random_uuid();
  original jsonb := jsonb_build_object('id','fixture-stock','productId',prod,'locationId',loc,
    'closed',2,'opened',2,'openedRemaining',120,'remainingEstimated',true,'min',1,'expiry','2027-01-02');
  expected jsonb := original - 'id' || '{"name":"Fixture rice","stockUnit":"bags","packSize":400,"packUnit":"g","freezerBoxId":null,"notes":""}';
  changes jsonb := '{"name":"Renamed rice","closed":3,"opened":2,"openedRemaining":150,"remainingEstimated":true,"min":2,"expiry":"2027-02-01","notes":"Upper shelf"}';
  req jsonb := jsonb_build_object('stockId','fixture-stock','mode','edit','expected',expected,'changes',changes);
  quick jsonb;
  r jsonb;
  s jsonb;
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  SELECT id INTO STRICT peer FROM auth.users WHERE id<>actor ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by)
    SELECT id,'Fictional stock edit',upper(substr(replace(id::text,'-',''),1,10)),actor
    FROM unnest(ARRAY[hid,other_household]) AS x(id);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner'),(hid,peer,'member'),(other_household,peer,'owner');
  IF has_function_privilege('anon','public.edit_normalized_stock(uuid,uuid,jsonb)','EXECUTE') OR
    has_function_privilege('service_role','public.edit_normalized_stock(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected grants';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.edit_normalized_stock(hid,op,req);
    RAISE EXCEPTION 'v1 accepted new operation';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
  RESET ROLE;

  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,loc,'location',jsonb_build_object('id',loc,'type','custom','customName','Vorrat')),
    (hid,prod,'product',jsonb_build_object('id',prod,'name','Fixture rice','ean','','categoryId',NULL,
      'defaultLocationId',loc,'stockUnit','bags','packSize',400,'packUnit','g')),
    (hid,'fixture-stock','stock',original);
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;

  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.edit_normalized_stock(other_household,op,req);
    RAISE EXCEPTION 'Non-member accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.edit_normalized_stock(hid,gen_random_uuid(),req||jsonb_build_object('changes',changes||'{"openedRemaining":801}'));
    RAISE EXCEPTION 'Remainder larger than capacity accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  BEGIN
    PERFORM public.edit_normalized_stock(hid,gen_random_uuid(),req||jsonb_build_object('changes',changes||jsonb_build_object('locationId',loc)));
    RAISE EXCEPTION 'Undeclared move allowed through editor';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  r := public.edit_normalized_stock(hid,op,req);
  IF r->'replayed' IS DISTINCT FROM 'false' OR jsonb_array_length(r->'records')<>3 OR
    public.edit_normalized_stock(hid,op,req) IS DISTINCT FROM r||'{"replayed":true}' THEN
    RAISE EXCEPTION 'Wrong edit receipt or replay';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',peer::text,true);
  SELECT data INTO STRICT s FROM public.household_items WHERE household_id=hid AND id='fixture-stock';
  IF s IS DISTINCT FROM original||(changes-'name') OR
     (SELECT data->>'name' FROM public.household_items WHERE household_id=hid AND id=prod) IS DISTINCT FROM 'Renamed rice'
  THEN RAISE EXCEPTION 'Shared data not updated or placement changed'; END IF;
  BEGIN
    PERFORM public.edit_normalized_stock(hid,gen_random_uuid(),req);
    RAISE EXCEPTION 'Stale form overwrote new data';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  quick := jsonb_build_object('stockId','fixture-stock','mode','consumeOpened','expected',expected||changes,'changes',NULL);
  r := public.edit_normalized_stock(hid,consume_op,quick);
  SELECT data INTO STRICT s FROM public.household_items WHERE household_id=hid AND id='fixture-stock';
  IF r->'opened' IS DISTINCT FROM '1'::jsonb OR jsonb_array_length(r->'records')<>2 OR
    NOT s @> '{"closed":3,"opened":1,"openedRemaining":null,"remainingEstimated":false,"notes":"Upper shelf"}' OR
    public.edit_normalized_stock(hid,consume_op,quick) IS DISTINCT FROM r||'{"replayed":true}' THEN
    RAISE EXCEPTION 'Opened-package consumption or replay changed unrelated quantities';
  END IF;
  IF (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log')<>2 OR
    EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid AND kind='purchase') THEN
    RAISE EXCEPTION 'Unexpected log or purchase rows';
  END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.inventory_operations WHERE household_id=hid)<>2 OR
    EXISTS (SELECT 1 FROM public.household_storage_v2_transactions WHERE household_id=hid) THEN
    RAISE EXCEPTION 'Lost idempotency ledger or orphan marker';
  END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: v2 stock edits and opened packages preserve placement and reject stale/foreign/replayed writes' AS result;
