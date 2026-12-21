-- Run only against an empty, isolated test database. All changes roll back.
BEGIN;
SET LOCAL lock_timeout='5s';
LOCK TABLE public.households IN SHARE ROW EXCLUSIVE MODE;
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  peer_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  berlin_day date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  rollout date := berlin_day-3;
  old jsonb := jsonb_build_object('id','plan:'||(rollout-1),'date',(rollout-1)::text,
    'mealId','meal-fixture','mealName','Soup','portions',1,'done',false);
  eligible jsonb := old||jsonb_build_object('id','plan:'||rollout,'date',rollout::text,'portions',3);
  today_plan jsonb := old||jsonb_build_object('id','plan:'||berlin_day,'date',berlin_day::text);
  payload jsonb := jsonb_build_object('planId',eligible->>'id','expected',eligible);
  r jsonb;
BEGIN
  IF EXISTS (SELECT 1 FROM public.households) THEN
    RAISE EXCEPTION 'Use an isolated test database with no preexisting households';
  END IF;
  IF public.normalized_meal_plan_automatic_from() IS NULL
    OR public.normalized_meal_plan_automatic_from()>berlin_day THEN
    RAISE EXCEPTION 'Invalid Berlin activation date';
  END IF;
  EXECUTE format('CREATE OR REPLACE FUNCTION public.normalized_meal_plan_automatic_from() RETURNS date LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS %L',
    format('SELECT %L::date', rollout));
  INSERT INTO auth.users(id,aud,role,email)
    VALUES(owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
          (peer_id,'authenticated','authenticated',peer_id||'@example.invalid'),
          (outsider_id,'authenticated','authenticated',outsider_id||'@example.invalid');
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(hid,'Automatic due plan fixture',upper(substr(replace(hid::text,'-',''),1,10)),owner_id);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,owner_id,'owner'),(hid,peer_id,'member');
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.complete_normalized_dated_meal_plan(hid,op,payload);
    RAISE EXCEPTION 'V1 call succeeded';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
  RESET ROLE;

  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,old->>'id','plan',old),(hid,eligible->>'id','plan',eligible),(hid,today_plan->>'id','plan',today_plan),
    (hid,'meal-fixture','meal','{"id":"meal-fixture","name":"Soup","date":"2026-03-01","portions":2,"small":1,"location":"Freezer","box":"","ingredients":[]}');
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;

  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.complete_normalized_dated_meal_plan(hid,op,payload);
    RAISE EXCEPTION 'Nonmember was allowed to deduct portions';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  r := public.complete_normalized_dated_meal_plan(hid,gen_random_uuid(),jsonb_build_object('planId',old->>'id','expected',old));
  IF r->>'status' IS DISTINCT FROM 'before_activation' THEN RAISE EXCEPTION 'Pre-activation plan was not skipped'; END IF;
  r := public.complete_normalized_dated_meal_plan(hid,gen_random_uuid(),jsonb_build_object('planId',today_plan->>'id','expected',today_plan));
  IF r->>'status' IS DISTINCT FROM 'not_due' THEN RAISE EXCEPTION 'Today was not skipped'; END IF;
  r := public.complete_normalized_dated_meal_plan(hid,gen_random_uuid(),payload||jsonb_build_object('expected',eligible||'{"portions":1}'));
  IF r->>'status' IS DISTINCT FROM 'superseded' THEN RAISE EXCEPTION 'Stale plan deducted portions'; END IF;
  IF (SELECT data->'portions' FROM public.household_items WHERE household_id=hid AND id='meal-fixture') IS DISTINCT FROM '2'::jsonb
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND kind='log') THEN
    RAISE EXCEPTION 'A skipped plan changed stock or logged movement';
  END IF;

  r := public.complete_normalized_dated_meal_plan(hid,op,payload);
  IF r->>'status' IS DISTINCT FROM 'completed' OR r->'shortfall' IS DISTINCT FROM '1'::jsonb
    OR jsonb_array_length(r->'records')<>3
    OR public.complete_normalized_dated_meal_plan(hid,op,payload) IS DISTINCT FROM r||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Unexpected completion or replay: %',r;
  END IF;
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  r := public.complete_normalized_dated_meal_plan(hid,gen_random_uuid(),payload);
  IF r->>'status' IS DISTINCT FROM 'superseded'
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log')<>1
    OR (SELECT data->'portions' FROM public.household_items WHERE household_id=hid AND id='meal-fixture') IS DISTINCT FROM '0'::jsonb
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=old->>'id') IS DISTINCT FROM old THEN
    RAISE EXCEPTION 'Peer duplicated the deduction or changed the old plan';
  END IF;
  RESET ROLE;
  RAISE NOTICE 'PASS: v2 automatic plan completion has no retroactive deductions';
END;
$test$;
ROLLBACK;

SELECT 'PASS: v2 automatic meal-plan deductions (fixtures rolled back)' AS result;
