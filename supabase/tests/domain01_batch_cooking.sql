-- DOMAIN-01 (#70): disposable TEST database only. Requires all previous migrations.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;
CREATE FUNCTION pg_temp.domain01_fail_cooked_batch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind='cooked_batch' AND NEW.id=current_setting('domain01.test_failed_batch',true) THEN
    RAISE EXCEPTION 'Injected cooking failure' USING ERRCODE='P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER domain01_test_fail_cooked_batch BEFORE INSERT ON public.household_items
  FOR EACH ROW EXECUTE FUNCTION pg_temp.domain01_fail_cooked_batch();
DO $test$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  bad_op uuid := gen_random_uuid();
  receipt jsonb;
  before_rows jsonb;
  payload jsonb := jsonb_build_object('domainVersion',2,'recipeId','soup','cookId','cook:1',
    'medium',3,'small',2,'preparedOn','2026-12-11','frozenOn','2026-12-11','location','Freezer B','box','2');
BEGIN
  IF NOT has_function_privilege('authenticated','public.complete_batch_cooking(uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('anon','public.complete_batch_cooking(uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('service_role','public.complete_batch_cooking(uuid,uuid,jsonb)','EXECUTE')
    OR has_table_privilege('authenticated','public.household_domain_versions','UPDATE') THEN
    RAISE EXCEPTION 'Unexpected privileges';
  END IF;
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'DOMAIN-01 fictional cooking',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (other_hid,'DOMAIN-01 fictional legacy',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  -- Simulate already validated v2 rows using the private cutover marker. The
  -- full migration is tested separately; this fixture targets cooking only.
  UPDATE public.household_domain_versions SET migration_txid=pg_current_xact_id() WHERE household_id=hid;
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'rice','product','{"id":"rice","name":"Rice","unit":"Packungen","min":4}'),
    (hid,'early','stock_batch','{"id":"early","productId":"rice","closed":1,"opened":1,"expiry":"2026-12-12"}'),
    (hid,'late','stock_batch','{"id":"late","productId":"rice","closed":3,"opened":1,"expiry":"2099-01-01"}'),
    (hid,'expired','stock_batch','{"id":"expired","productId":"rice","closed":8,"opened":0,"expiry":"2026-12-10"}'),
    (hid,'soup','recipe','{"id":"soup","name":"Soup","photoPath":"fictional/photo.png","ingredients":[{"productId":"rice","name":"Rice","qty":3}]}'),
    (hid,'old','cooked_batch','{"id":"old","recipeId":"soup","medium":2,"small":1,"preparedOn":"2020-01-01"}'),
    (hid,'cook:1','cook','{"id":"cook:1","recipeId":"soup"}'),
    (hid,'plan:1','plan','{"id":"plan:1","recipeId":"soup","allocations":[{"batchId":"old","medium":1,"small":1}]}'),
    (hid,'check:auto:rice','shopping','{"id":"check:auto:rice","checkedFor":"auto:rice","auto":true,"done":false,"qty":1,"unit":"Packungen","decisionToken":"fictional"}');
  UPDATE public.household_domain_versions SET domain_version=2,migration_txid=NULL WHERE household_id=hid;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','email','fictional@example.invalid')::text,true);
  BEGIN
    PERFORM public.complete_batch_cooking(other_hid,gen_random_uuid(),payload);
    RAISE EXCEPTION 'Nonmember accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(other_hid,actor,'owner');
  BEGIN
    PERFORM public.complete_batch_cooking(other_hid,gen_random_uuid(),payload);
    RAISE EXCEPTION 'Legacy household accepted';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  RAISE NOTICE 'PASS 01: membership, version and privileges';
  SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) INTO before_rows FROM public.household_items i WHERE i.household_id=hid;
  BEGIN
    PERFORM public.complete_batch_cooking(hid,bad_op,payload || '{"medium":-1}'::jsonb);
    RAISE EXCEPTION 'Negative quantity accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  BEGIN
    PERFORM public.complete_batch_cooking(hid,bad_op,payload || '{"cookId":"wrong"}'::jsonb);
    RAISE EXCEPTION 'Wrong slot accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  PERFORM set_config('domain01.test_failed_batch','cooked-batch:'||bad_op::text,true);
  BEGIN
    PERFORM public.complete_batch_cooking(hid,bad_op,payload);
    RAISE EXCEPTION 'Injected failure was not raised' USING ERRCODE='XX000';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM <> 'Injected cooking failure' THEN RAISE; END IF;
  END;
  PERFORM set_config('domain01.test_failed_batch','',true);
  IF before_rows IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.household_items i WHERE i.household_id=hid)
    OR EXISTS (SELECT 1 FROM public.inventory_operations WHERE household_id=hid AND operation_id=bad_op) THEN
    RAISE EXCEPTION 'Failed operation modified household or ledger';
  END IF;
  RAISE NOTICE 'PASS 02: validation and rollback';
  receipt := public.complete_batch_cooking(hid,op,payload);
  IF receipt->>'action' IS DISTINCT FROM 'complete_batch_cooking' OR receipt->'replayed' IS DISTINCT FROM 'false'::jsonb
    OR receipt->'used' IS DISTINCT FROM '["Rice ×3"]'::jsonb OR receipt->'missing' IS DISTINCT FROM '[]'::jsonb THEN
    RAISE EXCEPTION 'Wrong receipt: %',receipt;
  END IF;
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id='old') IS DISTINCT FROM
    '{"id":"old","recipeId":"soup","medium":2,"small":1,"preparedOn":"2020-01-01"}'::jsonb
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id='cooked-batch:'||op::text) IS DISTINCT FROM
    (jsonb_build_object('id','cooked-batch:'||op::text,'recipeId','soup','medium',3,'small',2,'preparedOn','2026-12-11','frozenOn','2026-12-11','location','Freezer B','box','2'))
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='cooked_batch') <> 2
    OR EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid AND id='cook:1') THEN
    RAISE EXCEPTION 'Batch or cooking slot incorrect';
  END IF;
  IF (SELECT data->'allocations' FROM public.household_items WHERE household_id=hid AND id='plan:1') IS DISTINCT FROM '[{"batchId":"old","medium":1,"small":1}]'::jsonb
    OR (SELECT data->>'photoPath' FROM public.household_items WHERE household_id=hid AND id='soup') IS DISTINCT FROM 'fictional/photo.png' THEN
    RAISE EXCEPTION 'Recipe or reservations modified';
  END IF;
  RAISE NOTICE 'PASS 03: independent lot, recipe and reservations';
  IF (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='early') IS DISTINCT FROM '0'::jsonb
    OR (SELECT data->'opened' FROM public.household_items WHERE household_id=hid AND id='early') IS DISTINCT FROM '0'::jsonb
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='late') IS DISTINCT FROM '3'::jsonb
    OR (SELECT data->'opened' FROM public.household_items WHERE household_id=hid AND id='late') IS DISTINCT FROM '0'::jsonb
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='expired') IS DISTINCT FROM '8'::jsonb
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log') <> 3 THEN
    RAISE EXCEPTION 'FEFO, quantities or movements incorrect';
  END IF;
  RAISE NOTICE 'PASS 04: FEFO and batch movement history';
  -- The requirement is recalculated from remaining stock and active cooking slots.
  -- A check for one package is still valid when the requirement is one.
  IF (SELECT data->'invalidated' FROM public.household_items WHERE household_id=hid AND id='check:auto:rice') = 'true'::jsonb THEN
    RAISE EXCEPTION 'Valid shopping check was invalidated';
  END IF;
  SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) INTO before_rows FROM public.household_items i WHERE i.household_id=hid;
  IF public.complete_batch_cooking(hid,op,payload) IS DISTINCT FROM receipt || '{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Wrong replay receipt';
  END IF;
  BEGIN
    PERFORM public.complete_batch_cooking(hid,op,payload||'{"small":3}'::jsonb);
    RAISE EXCEPTION 'Changed retry accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  IF before_rows IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.household_items i WHERE i.household_id=hid) THEN
    RAISE EXCEPTION 'Retry changed inventory';
  END IF;
  IF public.get_household_operation_status(hid,op,jsonb_build_object('action','complete_batch_cooking','payload',payload))->>'status' IS DISTINCT FROM 'committed' THEN
    RAISE EXCEPTION 'Receipt status does not recognize v2 operation';
  END IF;
  RAISE NOTICE 'PASS 05: exact replay and no duplicated writes';
  receipt := public.complete_batch_cooking(hid,gen_random_uuid(),payload||'{"cookId":null,"medium":0,"small":0}'::jsonb);
  IF (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='cooked_batch') <> 2
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='late') IS DISTINCT FROM '0'::jsonb
    OR (SELECT data->'invalidated' FROM public.household_items WHERE household_id=hid AND id='check:auto:rice') IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'Zero-portion cooking or shopping invalidation failed';
  END IF;
  RAISE NOTICE 'PASS 06: zero portions and transactional shopping invalidation';
  BEGIN
    UPDATE public.household_items SET data=data||'{"medium":99}'::jsonb WHERE household_id=hid AND id='old';
    RAISE EXCEPTION 'Direct legacy write accepted';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  BEGIN
    PERFORM public.adjust_inventory_quantity(hid,gen_random_uuid(),'old','M',1);
    RAISE EXCEPTION 'Legacy adjustment unexpectedly accepted';
  EXCEPTION WHEN SQLSTATE '22023' OR SQLSTATE '55000' THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.household_domain_versions WHERE household_id=hid AND (migration_txid IS NOT NULL OR cooking_txid IS NOT NULL)) THEN
    RAISE EXCEPTION 'Write authorization leaked';
  END IF;
  RAISE NOTICE 'PASS 07: private write authorization does not leak';
END;
$test$;
SELECT 'DOMAIN-01: batch cooking test groups completed; rolling back' AS result;
ROLLBACK;
