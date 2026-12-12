-- DOMAIN-01 (#70): disposable TEST database only; requires preceding migrations.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;
CREATE FUNCTION pg_temp.domain01_fail_cooked_log() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind='log' AND NEW.id=current_setting('domain01.test_failed_cooked_log',true) THEN
    RAISE EXCEPTION 'Injected cooked log failure' USING ERRCODE='P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER domain01_test_fail_cooked_log BEFORE INSERT ON public.household_items
  FOR EACH ROW EXECUTE FUNCTION pg_temp.domain01_fail_cooked_log();
DO $test$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
  consume_op uuid := gen_random_uuid();
  move_op uuid := gen_random_uuid();
  bad_op uuid := gen_random_uuid();
  base jsonb := '{"domainVersion":2,"recipeId":"soup"}';
  payload jsonb;
  receipt jsonb;
  original_batch jsonb;
  original_plan jsonb;
  before_rows jsonb;
BEGIN
  IF NOT has_function_privilege('authenticated','public.apply_cooked_batch_operation(uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('anon','public.apply_cooked_batch_operation(uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('service_role','public.apply_cooked_batch_operation(uuid,uuid,jsonb)','EXECUTE')
    OR has_table_privilege('authenticated','public.household_domain_versions','UPDATE') THEN
    RAISE EXCEPTION 'Unexpected privileges';
  END IF;
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'DOMAIN-01 fictional freezer',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (other_hid,'DOMAIN-01 fictional other',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  UPDATE public.household_domain_versions SET migration_txid=pg_current_xact_id() WHERE household_id=hid;
  original_plan := '{"id":"plan:2027-01-01","recipeId":"soup","done":false,"portions":3,"date":"2027-01-01","allocations":[{"batchId":"early","medium":2,"small":1}]}';
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'soup','recipe','{"id":"soup","name":"Soup","pdfPath":"fictional.pdf"}'),
    (hid,'early','cooked_batch','{"id":"early","recipeId":"soup","medium":3,"small":2,"preparedOn":"2026-01-01","frozenOn":"2026-01-02","location":"A","box":"1"}'),
    (hid,'late','cooked_batch','{"id":"late","recipeId":"soup","medium":4,"small":1,"preparedOn":"2026-02-01","frozenOn":"2026-02-02","location":"B","box":"2"}'),
    (hid,'plan:2027-01-01','plan',original_plan);
  UPDATE public.household_domain_versions SET domain_version=2,migration_txid=NULL WHERE household_id=hid;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','email','fictional@example.invalid')::text,true);
  payload := base||'{"action":"consume","batchId":null,"size":"M","quantity":2}'::jsonb;
  BEGIN
    PERFORM public.apply_cooked_batch_operation(other_hid,gen_random_uuid(),payload);
    RAISE EXCEPTION 'Nonmember accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(other_hid,actor,'owner');
  BEGIN
    PERFORM public.apply_cooked_batch_operation(other_hid,gen_random_uuid(),payload);
    RAISE EXCEPTION 'Legacy household accepted';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  RAISE NOTICE 'PASS 01: membership, domain version and privileges';

  receipt := public.apply_cooked_batch_operation(hid,consume_op,payload);
  IF receipt->>'action' IS DISTINCT FROM 'apply_cooked_batch_operation' OR receipt->'replayed' IS DISTINCT FROM 'false'::jsonb
    OR (SELECT data->'medium' FROM public.household_items WHERE household_id=hid AND id='early') IS DISTINCT FROM '2'::jsonb
    OR (SELECT data->'medium' FROM public.household_items WHERE household_id=hid AND id='late') IS DISTINCT FROM '3'::jsonb
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id='plan:2027-01-01') IS DISTINCT FROM original_plan
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log')<>2 THEN
    RAISE EXCEPTION 'Consumption did not preserve FIFO and reservation';
  END IF;
  IF public.apply_cooked_batch_operation(hid,consume_op,payload) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb
    OR public.get_household_operation_status(hid,consume_op,jsonb_build_object('action','apply_cooked_batch_operation','payload',payload))->>'status' IS DISTINCT FROM 'committed' THEN
    RAISE EXCEPTION 'Wrong operation replay or status';
  END IF;
  BEGIN
    PERFORM public.apply_cooked_batch_operation(hid,consume_op,payload||'{"quantity":1}'::jsonb);
    RAISE EXCEPTION 'Changed retry accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  RAISE NOTICE 'PASS 02: FIFO, reservation and idempotent retry';

  BEGIN
    PERFORM public.apply_cooked_batch_operation(hid,gen_random_uuid(),base||'{"action":"consume","batchId":"early","size":"M","quantity":1}'::jsonb);
    RAISE EXCEPTION 'Reserved portions consumed';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  SELECT data INTO STRICT original_batch FROM public.household_items WHERE household_id=hid AND id='early';
  payload := base||jsonb_build_object('action','move','batchId','early','medium',1,'small',0,'location','C','box','3','expected',original_batch);
  BEGIN
    PERFORM public.apply_cooked_batch_operation(hid,gen_random_uuid(),payload);
    RAISE EXCEPTION 'Reserved portions split';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  RAISE NOTICE 'PASS 03: reserved consumption and split rejected';

  payload := payload||'{"medium":0,"small":1}'::jsonb;
  PERFORM public.apply_cooked_batch_operation(hid,move_op,payload);
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id='cooked-batch:'||move_op::text) IS DISTINCT FROM
    original_batch||jsonb_build_object('id','cooked-batch:'||move_op::text,'parentBatchId','early','medium',0,'small',1,'location','C','box','3')
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id='early') IS DISTINCT FROM original_batch||'{"small":1}'::jsonb THEN
    RAISE EXCEPTION 'Split did not preserve dates and lineage';
  END IF;
  BEGIN
    PERFORM public.apply_cooked_batch_operation(hid,gen_random_uuid(),payload);
    RAISE EXCEPTION 'Stale transfer accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  SELECT data INTO STRICT original_batch FROM public.household_items WHERE household_id=hid AND id='early';
  PERFORM public.apply_cooked_batch_operation(hid,gen_random_uuid(),base||jsonb_build_object('action','move','batchId','early','medium',2,'small',1,'location','D','box','4','expected',original_batch));
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id='early') IS DISTINCT FROM original_batch||'{"location":"D","box":"4"}'::jsonb
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id='plan:2027-01-01') IS DISTINCT FROM original_plan
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='cooked_batch')<>3 THEN
    RAISE EXCEPTION 'Whole move did not retain identity and allocations';
  END IF;
  RAISE NOTICE 'PASS 04: partial and whole transfer, stale snapshot rejected';

  SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) INTO before_rows FROM public.household_items i WHERE i.household_id=hid;
  PERFORM set_config('domain01.test_failed_cooked_log','cooked-operation:'||bad_op::text||':1',true);
  BEGIN
    PERFORM public.apply_cooked_batch_operation(hid,bad_op,base||'{"action":"consume","batchId":"late","size":"S","quantity":1}'::jsonb);
    RAISE EXCEPTION 'Expected injected failure not raised';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM<>'Injected cooked log failure' THEN RAISE; END IF;
  END;
  IF (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.household_items i WHERE i.household_id=hid) IS DISTINCT FROM before_rows
    OR EXISTS (SELECT 1 FROM public.inventory_operations WHERE household_id=hid AND operation_id=bad_op)
    OR EXISTS (SELECT 1 FROM public.household_domain_versions WHERE household_id=hid AND (migration_txid IS NOT NULL OR cooking_txid IS NOT NULL)) THEN
    RAISE EXCEPTION 'Partial write or private marker leaked';
  END IF;
  RAISE NOTICE 'PASS 05: rollback of inventory, log and receipt';
  IF (SELECT data->>'pdfPath' FROM public.household_items WHERE household_id=hid AND id='soup') IS DISTINCT FROM 'fictional.pdf'
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log')<>4 THEN
    RAISE EXCEPTION 'Recipe or movement history changed unexpectedly';
  END IF;
  BEGIN
    UPDATE public.household_items SET data=jsonb_set(data,'{medium}','99'::jsonb) WHERE household_id=hid AND id='early';
    RAISE EXCEPTION 'Direct legacy write accepted';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  RAISE NOTICE 'PASS 06: recipe, history and legacy write guard';
END;
$test$;
SELECT 'DOMAIN-01: cooked batch operation test groups completed; rolling back' AS result;
ROLLBACK;
