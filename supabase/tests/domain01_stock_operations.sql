-- DOMAIN-01 (#70): disposable TEST database only. Requires all previous migrations.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;
CREATE FUNCTION pg_temp.domain01_fail_stock_log() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind='log' AND NEW.id=current_setting('domain01.test_failed_stock_log',true) THEN
    RAISE EXCEPTION 'Injected stock log failure' USING ERRCODE='P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER domain01_test_fail_stock_log BEFORE INSERT ON public.household_items
  FOR EACH ROW EXECUTE FUNCTION pg_temp.domain01_fail_stock_log();
DO $test$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
  receive_op uuid := gen_random_uuid();
  move_op uuid := gen_random_uuid();
  bad_op uuid := gen_random_uuid();
  receipt jsonb;
  before_rows jsonb;
  expected_batch jsonb;
  move_payload jsonb;
  day date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  base jsonb := '{"domainVersion":2,"productId":"rice"}';
  receive_payload jsonb;
BEGIN
  IF NOT has_function_privilege('authenticated','public.apply_stock_batch_operation(uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('anon','public.apply_stock_batch_operation(uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('service_role','public.apply_stock_batch_operation(uuid,uuid,jsonb)','EXECUTE')
    OR has_table_privilege('authenticated','public.household_domain_versions','UPDATE') THEN
    RAISE EXCEPTION 'Unexpected privileges';
  END IF;
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'DOMAIN-01 fictional pantry',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (other_hid,'DOMAIN-01 fictional other',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  UPDATE public.household_domain_versions SET migration_txid=pg_current_xact_id() WHERE household_id=hid;
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'rice','product','{"id":"rice","name":"Rice","unit":"Packungen","min":20}'),
    (hid,'early','stock_batch',jsonb_build_object('id','early','productId','rice','closed',3,'opened',1,'expiry',(day+1)::text,'location','A','notes','fictional')),
    (hid,'late','stock_batch',jsonb_build_object('id','late','productId','rice','closed',4,'opened',0,'expiry',(day+30)::text,'location','B','notes','')),
    (hid,'expired','stock_batch',jsonb_build_object('id','expired','productId','rice','closed',8,'opened',0,'expiry',(day-1)::text,'location','A','notes','')),
    (hid,'check:auto:rice','shopping','{"id":"check:auto:rice","checkedFor":"auto:rice","auto":true,"done":false,"qty":12,"unit":"Packungen","decisionToken":"fictional"}');
  UPDATE public.household_domain_versions SET domain_version=2,migration_txid=NULL WHERE household_id=hid;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','email','fictional@example.invalid')::text,true);
  receive_payload := base||jsonb_build_object('action','receive','closed',2,'opened',0,'unit','Packungen','expiry',(day+60)::text,'location','C','notes','purchase');
  BEGIN
    PERFORM public.apply_stock_batch_operation(other_hid,gen_random_uuid(),receive_payload);
    RAISE EXCEPTION 'Nonmember accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(other_hid,actor,'owner');
  BEGIN
    PERFORM public.apply_stock_batch_operation(other_hid,gen_random_uuid(),receive_payload);
    RAISE EXCEPTION 'Legacy household accepted';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  RAISE NOTICE 'PASS 01: membership, domain version and privileges';

  receipt := public.apply_stock_batch_operation(hid,receive_op,receive_payload);
  IF receipt->>'action' IS DISTINCT FROM 'apply_stock_batch_operation' OR receipt->'replayed' IS DISTINCT FROM 'false'::jsonb
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='early') IS DISTINCT FROM '3'::jsonb
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id='stock-batch:'||receive_op::text) IS DISTINCT FROM
      jsonb_build_object('id','stock-batch:'||receive_op::text,'productId','rice','closed',2,'opened',0,'expiry',(day+60)::text,'location','C','notes','purchase')
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='stock_batch')<>4 THEN
    RAISE EXCEPTION 'Receive did not create an independent batch';
  END IF;
  IF public.apply_stock_batch_operation(hid,receive_op,receive_payload) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb
    OR public.get_household_operation_status(hid,receive_op,jsonb_build_object('action','apply_stock_batch_operation','payload',receive_payload))->>'status' IS DISTINCT FROM 'committed' THEN
    RAISE EXCEPTION 'Wrong operation replay or status';
  END IF;
  BEGIN
    PERFORM public.apply_stock_batch_operation(hid,receive_op,receive_payload||'{"closed":3}'::jsonb);
    RAISE EXCEPTION 'Changed retry accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  RAISE NOTICE 'PASS 02: independent receipt and idempotent retry';

  PERFORM public.apply_stock_batch_operation(hid,gen_random_uuid(),base||'{"action":"open","batchId":null,"quantity":2,"which":"closed"}'::jsonb);
  IF (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='early') IS DISTINCT FROM '1'::jsonb
    OR (SELECT data->'opened' FROM public.household_items WHERE household_id=hid AND id='early') IS DISTINCT FROM '3'::jsonb
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='expired') IS DISTINCT FROM '8'::jsonb THEN
    RAISE EXCEPTION 'Opening did not preserve total or FEFO';
  END IF;
  PERFORM public.apply_stock_batch_operation(hid,gen_random_uuid(),base||'{"action":"consume","batchId":null,"quantity":3,"which":"closed"}'::jsonb);
  IF (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='early') IS DISTINCT FROM '0'::jsonb
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='late') IS DISTINCT FROM '2'::jsonb
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='expired') IS DISTINCT FROM '8'::jsonb
    OR (SELECT data->'invalidated' FROM public.household_items WHERE household_id=hid AND id='check:auto:rice') IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'FEFO or shopping decision invalidation failed';
  END IF;
  RAISE NOTICE 'PASS 03: opening, FEFO consumption and shopping decisions';

  SELECT i.data INTO expected_batch FROM public.household_items i WHERE i.household_id=hid AND i.id='late';
  move_payload := base||jsonb_build_object('action','move','batchId','late','closed',1,'opened',0,'location','D','expected',expected_batch);
  PERFORM public.apply_stock_batch_operation(hid,move_op,move_payload);
  IF (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='late') IS DISTINCT FROM '1'::jsonb
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id='stock-batch:'||move_op::text) IS DISTINCT FROM
      expected_batch||jsonb_build_object('id','stock-batch:'||move_op::text,'parentBatchId','late','closed',1,'opened',0,'location','D') THEN
    RAISE EXCEPTION 'Partial transfer lost quantity or metadata';
  END IF;
  BEGIN
    PERFORM public.apply_stock_batch_operation(hid,gen_random_uuid(),move_payload);
    RAISE EXCEPTION 'Stale transfer accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  SELECT i.data INTO expected_batch FROM public.household_items i WHERE i.household_id=hid AND i.id='late';
  PERFORM public.apply_stock_batch_operation(hid,gen_random_uuid(),base||jsonb_build_object('action','move','batchId','late','closed',1,'opened',0,'location','E','expected',expected_batch));
  IF (SELECT data->>'location' FROM public.household_items WHERE household_id=hid AND id='late') IS DISTINCT FROM 'E'
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='stock_batch')<>5 THEN
    RAISE EXCEPTION 'Whole transfer changed identity';
  END IF;
  RAISE NOTICE 'PASS 04: partial and whole moves, stale precondition';

  SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) INTO before_rows FROM public.household_items i WHERE i.household_id=hid;
  BEGIN
    PERFORM public.apply_stock_batch_operation(hid,bad_op,base||'{"action":"consume","batchId":null,"quantity":99,"which":"closed"}'::jsonb);
    RAISE EXCEPTION 'Insufficient stock accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  BEGIN
    PERFORM public.apply_stock_batch_operation(hid,bad_op,base||'{"action":"consume","batchId":"expired","quantity":1,"which":"closed"}'::jsonb);
    RAISE EXCEPTION 'Expired stock consumed';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  BEGIN
    PERFORM public.apply_stock_batch_operation(hid,bad_op,receive_payload||'{"unit":"Dosen"}'::jsonb);
    RAISE EXCEPTION 'Incompatible unit accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  PERFORM set_config('domain01.test_failed_stock_log','stock-operation:'||bad_op::text||':1',true);
  BEGIN
    PERFORM public.apply_stock_batch_operation(hid,bad_op,receive_payload);
    RAISE EXCEPTION 'Injected failure was not raised' USING ERRCODE='XX000';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM <> 'Injected stock log failure' THEN RAISE; END IF;
  END;
  PERFORM set_config('domain01.test_failed_stock_log','',true);
  IF before_rows IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.household_items i WHERE i.household_id=hid)
    OR EXISTS (SELECT 1 FROM public.inventory_operations WHERE household_id=hid AND operation_id=bad_op) THEN
    RAISE EXCEPTION 'Failed operation modified household or ledger';
  END IF;
  RAISE NOTICE 'PASS 05: rejected operations and rollback after writing stock';

  BEGIN
    UPDATE public.household_items SET data=data||'{"closed":99}'::jsonb WHERE household_id=hid AND id='early';
    RAISE EXCEPTION 'Direct write accepted';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.household_domain_versions WHERE household_id=hid AND (migration_txid IS NOT NULL OR cooking_txid IS NOT NULL)) THEN
    RAISE EXCEPTION 'Write authorization leaked';
  END IF;
  IF (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log')<>6 THEN
    RAISE EXCEPTION 'Unexpected movement count';
  END IF;
  RAISE NOTICE 'PASS 06: movement history and private authorization';
END;
$test$;
SELECT 'DOMAIN-01: stock batch operation test groups completed; rolling back' AS result;
ROLLBACK;
