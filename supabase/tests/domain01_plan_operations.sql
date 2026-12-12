-- DOMAIN-01 (#70): disposable TEST database only.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE FUNCTION pg_temp.domain01_fail_plan_log() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind='log' AND NEW.id=current_setting('domain01.test_failed_plan_log',true) THEN
    RAISE EXCEPTION 'Injected plan log failure' USING ERRCODE='P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER domain01_test_fail_plan_log BEFORE INSERT ON public.household_items FOR EACH ROW EXECUTE FUNCTION pg_temp.domain01_fail_plan_log();
DO $test$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
  save_op uuid := gen_random_uuid();
  complete_op uuid := gen_random_uuid();
  failed_op uuid := gen_random_uuid();
  today_berlin date := (clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  future_date text := (today_berlin+1)::text;
  past_date text := (today_berlin-1)::text;
  future_id text := 'plan:'||future_date;
  past_id text := 'plan:'||past_date;
  original_plan jsonb;
  saved_plan jsonb;
  payload jsonb;
  receipt jsonb;
  before_rows jsonb;
BEGIN
  IF NOT has_function_privilege('authenticated','public.apply_batch_plan_operation(uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('anon','public.apply_batch_plan_operation(uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('service_role','public.apply_batch_plan_operation(uuid,uuid,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'Unexpected privileges'; END IF;
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'DOMAIN-01 fictional planning',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (other_hid,'DOMAIN-01 fictional other',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  UPDATE public.household_domain_versions SET migration_txid=pg_current_xact_id() WHERE household_id=hid;
  original_plan := jsonb_build_object('id',past_id,'date',past_date,'recipeId','soup','done',false,'portions',3,'allocations','[{"batchId":"early","medium":2,"small":1}]'::jsonb);
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'soup','recipe','{"id":"soup","name":"Soup","pdfPath":"fictional.pdf"}'),
    (hid,'early','cooked_batch','{"id":"early","recipeId":"soup","medium":3,"small":2,"preparedOn":"2026-01-01","frozenOn":"2026-01-02","location":"A","box":"1"}'),
    (hid,'late','cooked_batch','{"id":"late","recipeId":"soup","medium":4,"small":1,"preparedOn":"2026-02-01","frozenOn":"2026-02-02","location":"B","box":"2"}'),
    (hid,past_id,'plan',original_plan);
  UPDATE public.household_domain_versions SET domain_version=2,migration_txid=NULL WHERE household_id=hid;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','email','fictional@example.invalid')::text,true);
  payload := jsonb_build_object('domainVersion',2,'action','save','date',future_date,'expected',NULL,'recipeId','soup','allocations','[{"batchId":"early","medium":1,"small":1},{"batchId":"late","medium":1,"small":0}]'::jsonb);
  BEGIN
    PERFORM public.apply_batch_plan_operation(other_hid,gen_random_uuid(),payload);
    RAISE EXCEPTION 'Nonmember accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(other_hid,actor,'owner');
  BEGIN
    PERFORM public.apply_batch_plan_operation(other_hid,gen_random_uuid(),payload);
    RAISE EXCEPTION 'Legacy household accepted';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  RAISE NOTICE 'PASS 01: membership and version';
  receipt := public.apply_batch_plan_operation(hid,save_op,payload);
  SELECT data INTO STRICT saved_plan FROM public.household_items WHERE household_id=hid AND id=future_id;
  IF saved_plan->'portions' IS DISTINCT FROM '3'::jsonb OR saved_plan->'allocations' IS DISTINCT FROM payload->'allocations'
    OR (SELECT data->'medium' FROM public.household_items WHERE household_id=hid AND id='early') IS DISTINCT FROM '3'::jsonb
    OR public.apply_batch_plan_operation(hid,save_op,payload) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN RAISE EXCEPTION 'Invalid reservation or replay'; END IF;
  BEGIN
    PERFORM public.apply_batch_plan_operation(hid,gen_random_uuid(),payload);
    RAISE EXCEPTION 'Stale creation accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  BEGIN
    PERFORM public.apply_batch_plan_operation(hid,gen_random_uuid(),payload||jsonb_build_object('expected',saved_plan,'allocations','[{"batchId":"early","medium":2,"small":0}]'::jsonb));
    RAISE EXCEPTION 'Overreservation accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  RAISE NOTICE 'PASS 02: reservation, replay, stale write and oversubscription';
  PERFORM public.apply_batch_plan_operation(hid,gen_random_uuid(),payload||jsonb_build_object('expected',saved_plan,'allocations','[{"batchId":"early","medium":1,"small":0}]'::jsonb));
  BEGIN
    PERFORM public.apply_batch_plan_operation(hid,gen_random_uuid(),jsonb_build_object('domainVersion',2,'action','cancel','date',future_date,'expected',saved_plan));
    RAISE EXCEPTION 'Stale cancellation accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  SELECT data INTO STRICT saved_plan FROM public.household_items WHERE household_id=hid AND id=future_id;
  PERFORM public.apply_batch_plan_operation(hid,gen_random_uuid(),jsonb_build_object('domainVersion',2,'action','cancel','date',future_date,'expected',saved_plan));
  IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id=future_id) THEN RAISE EXCEPTION 'Plan not canceled'; END IF;
  RAISE NOTICE 'PASS 03: editing and cancellation release only their own reservation';
  payload := jsonb_build_object('domainVersion',2,'action','complete','date',past_date,'expected',original_plan);
  SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) INTO before_rows FROM public.household_items i WHERE i.household_id=hid;
  PERFORM set_config('domain01.test_failed_plan_log','plan-operation:'||failed_op::text||':1',true);
  BEGIN
    PERFORM public.apply_batch_plan_operation(hid,failed_op,payload);
    RAISE EXCEPTION 'Expected injected failure' USING ERRCODE='XX000';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM<>'Injected plan log failure' THEN RAISE; END IF;
  END;
  IF (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.household_items i WHERE i.household_id=hid) IS DISTINCT FROM before_rows
    OR EXISTS(SELECT 1 FROM public.inventory_operations WHERE household_id=hid AND operation_id=failed_op) THEN RAISE EXCEPTION 'Incomplete rollback'; END IF;
  RAISE NOTICE 'PASS 04: rollback after batch update';
  receipt := public.apply_batch_plan_operation(hid,complete_op,payload);
  IF (SELECT data->'medium' FROM public.household_items WHERE household_id=hid AND id='early') IS DISTINCT FROM '1'::jsonb
    OR (SELECT data->'small' FROM public.household_items WHERE household_id=hid AND id='early') IS DISTINCT FROM '1'::jsonb
    OR (SELECT data->'medium' FROM public.household_items WHERE household_id=hid AND id='late') IS DISTINCT FROM '4'::jsonb
    OR (SELECT data->'done' FROM public.household_items WHERE household_id=hid AND id=past_id) IS DISTINCT FROM 'true'::jsonb
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log')<>1
    OR public.apply_batch_plan_operation(hid,complete_op,payload) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN RAISE EXCEPTION 'Invalid completion'; END IF;
  BEGIN
    PERFORM public.apply_batch_plan_operation(hid,gen_random_uuid(),payload);
    RAISE EXCEPTION 'Second completion accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  IF (SELECT data->>'pdfPath' FROM public.household_items WHERE household_id=hid AND id='soup') IS DISTINCT FROM 'fictional.pdf' THEN RAISE EXCEPTION 'Recipe changed'; END IF;
  RAISE NOTICE 'PASS 05: exact batch completion, history and replay';
  BEGIN
    UPDATE public.household_items SET data=data||'{"done":false}'::jsonb WHERE household_id=hid AND id=past_id;
    RAISE EXCEPTION 'Direct legacy plan write accepted';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  RAISE NOTICE 'PASS 06: plan writes require a privileged v2 operation';
END;
$test$;
SELECT 'DOMAIN-01: batch plan operation test groups completed; rolling back' AS result;
ROLLBACK;
