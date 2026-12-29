-- Disposable empty V2 fixture, all writes rolled back.
BEGIN;
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  peer_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  old jsonb := '{"monthly":{"2026-03":10000},"mealCents":null,"basket":[],"waste":[]}'::jsonb;
  changed jsonb;
  result jsonb;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) THEN RAISE EXCEPTION 'Use empty isolated test database'; END IF;
  INSERT INTO auth.users(id,aud,role,email)
    VALUES(owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
          (peer_id,'authenticated','authenticated',peer_id||'@example.invalid'),
          (outsider_id,'authenticated','authenticated',outsider_id||'@example.invalid');
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(hid,'Fictional classification',upper(substr(replace(hid::text,'-',''),1,10)),owner_id);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,owner_id,'owner'),(hid,peer_id,'member');
  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  result := public.save_household_food_budget(hid,0,old);
  IF result->'settings' IS DISTINCT FROM old THEN RAISE EXCEPTION 'Old contract changed'; END IF;
  changed := old||'{"classification":{"categories":{"fictional-food":"food"},"expenses":{"[\"fictional-purchase\",null]":"pets"}}}'::jsonb;
  result := public.save_household_food_budget(hid,1,changed);
  IF result->'settings' IS DISTINCT FROM changed OR result->>'revision' <> '2' THEN RAISE EXCEPTION 'Classification write failed'; END IF;
  IF public.save_household_food_budget(hid,1,changed) IS DISTINCT FROM result THEN RAISE EXCEPTION 'Identical retry failed'; END IF;
  BEGIN
    PERFORM public.save_household_food_budget(hid,2,changed||'{"classification":{"categories":{"x":"unknown"},"expenses":{}}}');
    RAISE EXCEPTION 'Invalid group accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.save_household_food_budget(hid,2,changed||'{"classification":{"categories":[],"expenses":{}}}');
    RAISE EXCEPTION 'Invalid classification shape accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  IF (SELECT settings FROM public.household_food_budget WHERE household_id=hid) IS DISTINCT FROM changed THEN RAISE EXCEPTION 'Peer read failed'; END IF;
  BEGIN
    PERFORM public.save_household_food_budget(hid,1,changed||'{"mealCents":500}');
    RAISE EXCEPTION 'Stale edit accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  result := public.save_household_food_budget(hid,2,old||'{"mealCents":700}');
  IF result->'settings'->'classification' IS DISTINCT FROM changed->'classification' THEN RAISE EXCEPTION 'Legacy client removed classification'; END IF;
  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  IF EXISTS(SELECT 1 FROM public.household_food_budget WHERE household_id=hid) THEN RAISE EXCEPTION 'Outsider read classification'; END IF;
  BEGIN
    PERFORM public.save_household_food_budget(hid,3,changed);
    RAISE EXCEPTION 'Outsider wrote classification';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  IF has_function_privilege('anon','public.save_household_food_budget(uuid,integer,jsonb)','EXECUTE') OR
    NOT has_function_privilege('authenticated','public.save_household_food_budget(uuid,integer,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'Incorrect RPC ACL'; END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: budget classification, CAS, legacy writes, RLS and rollback';
