-- DOMAIN-01 (#70): disposable test database only; requires cutover migrations.
-- Run before installing domain_state for RED; install it for GREEN.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;
DO $test$
DECLARE
  actor uuid;
  outsider uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  incomplete_op uuid := gen_random_uuid();
  request_data jsonb := '{"item_id":"rice","quantity":"closed","delta":1}';
  before_rows jsonb;
  actual jsonb;
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','service_role'] LOOP
    IF has_function_privilege(role_name,'public.get_household_domain_state(uuid)','EXECUTE')
      OR has_function_privilege(role_name,'public.get_household_operation_status(uuid,uuid,jsonb)','EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected API permission: %', role_name;
    END IF;
  END LOOP;
  IF NOT has_function_privilege('authenticated','public.get_household_domain_state(uuid)','EXECUTE')
    OR NOT has_function_privilege('authenticated','public.get_household_operation_status(uuid,uuid,jsonb)','EXECUTE')
    OR has_table_privilege('authenticated','public.inventory_operations','SELECT')
    OR has_table_privilege('authenticated','public.household_domain_versions','UPDATE') THEN
    RAISE EXCEPTION 'Unexpected role grants';
  END IF;
  RAISE NOTICE 'PASS 01: restricted RPC grants and private tables';
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'DOMAIN-01 state fixture A',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (other_hid,'DOMAIN-01 state fixture B',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner'),(other_hid,actor,'owner');
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request,result) VALUES
    (hid,op,actor,request_data,'{"legacyInventory":"must not leak"}'),
    (hid,incomplete_op,actor,request_data,NULL);
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  IF public.get_household_domain_state(hid) IS DISTINCT FROM jsonb_build_object('householdId',hid,'domainVersion',1) THEN
    RAISE EXCEPTION 'Incorrect legacy state';
  END IF;
  RAISE NOTICE 'PASS 02: legacy version discovery';
  -- Change only a fictional fixture marker to test version discovery. The real
  -- cutover itself is covered in domain01_cutover.sql and concurrency tests.
  UPDATE public.household_domain_versions SET domain_version=2 WHERE household_id=hid;
  IF public.get_household_domain_state(hid) IS DISTINCT FROM jsonb_build_object('householdId',hid,'domainVersion',2)
    OR public.get_household_domain_state(other_hid)->'domainVersion' IS DISTINCT FROM '1'::jsonb THEN
    RAISE EXCEPTION 'Version isolation failed';
  END IF;
  RAISE NOTICE 'PASS 03: migrated version and household isolation';
  SELECT jsonb_agg(to_jsonb(o) ORDER BY o.operation_id) INTO before_rows FROM public.inventory_operations o WHERE o.household_id=hid;
  actual := public.get_household_operation_status(hid,op,request_data);
  IF actual IS DISTINCT FROM jsonb_build_object('householdId',hid,'domainVersion',2,'operationId',op,'status','committed') THEN
    RAISE EXCEPTION 'Invalid receipt status or leaked result';
  END IF;
  IF public.get_household_operation_status(other_hid,op,request_data) IS DISTINCT FROM
    jsonb_build_object('householdId',other_hid,'domainVersion',1,'operationId',op,'status','not_found') THEN
    RAISE EXCEPTION 'Receipt crosses household boundary';
  END IF;
  RAISE NOTICE 'PASS 04: committed receipt, no legacy result, scoped missing receipt';
  BEGIN
    PERFORM public.get_household_operation_status(hid,op,request_data || '{"delta":2}'::jsonb);
    RAISE EXCEPTION 'Mismatched request accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  UPDATE public.inventory_operations SET actor_id=outsider WHERE household_id=hid AND operation_id=op;
  BEGIN
    PERFORM public.get_household_operation_status(hid,op,request_data);
    RAISE EXCEPTION 'Mismatched actor accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  UPDATE public.inventory_operations SET actor_id=actor WHERE household_id=hid AND operation_id=op;
  RAISE NOTICE 'PASS 05: exact request and actor required';
  BEGIN
    PERFORM public.get_household_operation_status(hid,incomplete_op,request_data);
    RAISE EXCEPTION 'Incomplete receipt accepted';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  BEGIN
    PERFORM public.get_household_operation_status(hid,NULL,request_data);
    RAISE EXCEPTION 'Missing operation ID accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  RAISE NOTICE 'PASS 06: invalid and incomplete receipts rejected';
  PERFORM set_config('request.jwt.claim.sub', outsider::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated')::text,true);
  BEGIN
    PERFORM public.get_household_domain_state(hid);
    RAISE EXCEPTION 'Nonmember version access';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  BEGIN
    PERFORM public.get_household_operation_status(hid,op,request_data);
    RAISE EXCEPTION 'Nonmember receipt access';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  RAISE NOTICE 'PASS 07: nonmember denied';
  PERFORM set_config('request.jwt.claim.sub', actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  DELETE FROM public.household_domain_versions WHERE household_id=other_hid;
  BEGIN
    PERFORM public.get_household_domain_state(other_hid);
    RAISE EXCEPTION 'Missing marker accepted';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  IF before_rows IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(o) ORDER BY o.operation_id) FROM public.inventory_operations o WHERE o.household_id=hid) THEN
    RAISE EXCEPTION 'Receipt data changed';
  END IF;
  RAISE NOTICE 'PASS 08: missing marker blocked and receipts unchanged';
END;
$test$;
SELECT 'DOMAIN-01: domain state and receipt test groups completed; rolling back' AS result;
ROLLBACK;
