-- DOMAIN-01 (#70): disposable TEST database only.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION pg_temp.domain01_fail_purchase() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind='purchase' AND NEW.id=current_setting('domain01.test_failed_purchase',true) THEN
    RAISE EXCEPTION 'Injected purchase failure' USING ERRCODE='P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER domain01_test_fail_purchase BEFORE INSERT ON public.household_items FOR EACH ROW EXECUTE FUNCTION pg_temp.domain01_fail_purchase();
DO $test$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  bad_op uuid := gen_random_uuid();
  free_op uuid := gen_random_uuid();
  receipt jsonb;
  before_rows jsonb;
  day date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  payload jsonb := '{"domainVersion":2,"productId":"rice","quantity":2,"unit":"Packungen","expiry":null,"location":"A","notes":"","shop":"Fictional shop","totalCents":499,"requirementQuantity":3}';
BEGIN
  IF NOT has_function_privilege('authenticated','public.register_batch_purchase(uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('anon','public.register_batch_purchase(uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('service_role','public.register_batch_purchase(uuid,uuid,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'Unexpected privileges'; END IF;
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'DOMAIN-01 fictional purchase',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (other_hid,'DOMAIN-01 fictional other',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  UPDATE public.household_domain_versions SET migration_txid=pg_current_xact_id() WHERE household_id=hid;
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'rice','product','{"id":"rice","name":"Rice","unit":"Packungen","min":5}'),
    (hid,'fresh','stock_batch',jsonb_build_object('id','fresh','productId','rice','closed',2,'opened',0,'expiry',day::text,'location','A','notes','')),
    (hid,'expired','stock_batch',jsonb_build_object('id','expired','productId','rice','closed',8,'opened',0,'expiry',(day-1)::text,'location','A','notes','')),
    (hid,'check:auto:rice','shopping','{"id":"check:auto:rice","checkedFor":"auto:rice","auto":true,"done":false,"qty":3,"unit":"Packungen","decisionToken":"fictional"}');
  UPDATE public.household_domain_versions SET domain_version=2,migration_txid=NULL WHERE household_id=hid;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','email','fictional@example.invalid')::text,true);
  BEGIN
    PERFORM public.register_batch_purchase(other_hid,gen_random_uuid(),payload);
    RAISE EXCEPTION 'Nonmember accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(other_hid,actor,'owner');
  BEGIN
    PERFORM public.register_batch_purchase(other_hid,gen_random_uuid(),payload);
    RAISE EXCEPTION 'Legacy household accepted';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
  RAISE NOTICE 'PASS 01: permissions and domain version';
  receipt := public.register_batch_purchase(hid,op,payload);
  IF receipt->>'action' IS DISTINCT FROM 'register_batch_purchase' OR receipt->'replayed' IS DISTINCT FROM 'false'::jsonb
    OR jsonb_array_length(receipt->'records')<>5
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='stock-batch:'||op::text) IS DISTINCT FROM '2'::jsonb
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='fresh') IS DISTINCT FROM '2'::jsonb
    OR (SELECT data->'totalCents' FROM public.household_items WHERE household_id=hid AND id='purchase:'||op::text) IS DISTINCT FROM '499'::jsonb
    OR (SELECT data->>'batchId' FROM public.household_items WHERE household_id=hid AND id='purchase:'||op::text) IS DISTINCT FROM 'stock-batch:'||op::text
    OR (SELECT data->'done' FROM public.household_items WHERE household_id=hid AND id='bought:'||op::text) IS DISTINCT FROM 'true'::jsonb
    OR (SELECT data->'invalidated' FROM public.household_items WHERE household_id=hid AND id='check:auto:rice') IS DISTINCT FROM 'true'::jsonb
    OR (SELECT quantity FROM public._domain_v2_shopping_requirements(hid,day) WHERE requirement_id='auto:rice') IS DISTINCT FROM 1::numeric THEN
    RAISE EXCEPTION 'Atomic purchase or requirement update failed'; END IF;
  RAISE NOTICE 'PASS 02: independent lot, exact expense, purchase history and remaining requirement';
  IF public.register_batch_purchase(hid,op,payload) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb
    OR public.get_household_operation_status(hid,op,jsonb_build_object('action','register_batch_purchase','payload',payload))->>'status' IS DISTINCT FROM 'committed'
    OR (SELECT count(*) FROM public.inventory_operations WHERE household_id=hid)<>1 THEN RAISE EXCEPTION 'Retry mismatch'; END IF;
  BEGIN
    PERFORM public.register_batch_purchase(hid,op,payload||'{"totalCents":500}');
    RAISE EXCEPTION 'Changed retry accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  RAISE NOTICE 'PASS 03: replay and immutable purchase identity';
  BEGIN
    PERFORM public.register_batch_purchase(hid,gen_random_uuid(),payload);
    RAISE EXCEPTION 'Stale requirement accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.register_batch_purchase(hid,gen_random_uuid(),payload||'{"requirementQuantity":null,"totalCents":1.5}');
    RAISE EXCEPTION 'Fractional cents accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  RAISE NOTICE 'PASS 04: stale requirement and invalid monetary input';
  SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) INTO before_rows FROM public.household_items i WHERE i.household_id=hid;
  PERFORM set_config('domain01.test_failed_purchase','purchase:'||bad_op::text,true);
  BEGIN
    PERFORM public.register_batch_purchase(hid,bad_op,payload||'{"requirementQuantity":null}');
    RAISE EXCEPTION 'Expected injected failure';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM<>'Injected purchase failure' THEN RAISE; END IF;
  END;
  IF (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.household_items i WHERE i.household_id=hid) IS DISTINCT FROM before_rows
    OR EXISTS (SELECT 1 FROM public.inventory_operations WHERE household_id=hid AND operation_id=bad_op)
    OR EXISTS (SELECT 1 FROM public.household_domain_versions WHERE household_id=hid AND cooking_txid IS NOT NULL) THEN RAISE EXCEPTION 'Rollback incomplete'; END IF;
  RAISE NOTICE 'PASS 05: rollback of stock receipt, expense and operation ledger';
  PERFORM public.register_batch_purchase(hid,free_op,payload||'{"requirementQuantity":null}');
  IF EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid AND id='bought:'||free_op::text)
    OR NOT EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid AND id='purchase:'||free_op::text) THEN RAISE EXCEPTION 'Unplanned purchase fabricated shopping confirmation'; END IF;
  RAISE NOTICE 'PASS 06: unplanned purchase';
END;
$test$;
DO $$ BEGIN RAISE NOTICE 'DOMAIN-01: batch purchase test groups completed; rolling back'; END; $$;
ROLLBACK;
