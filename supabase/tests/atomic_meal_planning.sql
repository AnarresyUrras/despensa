-- DB-03: run ONLY in the dedicated test project's SQL Editor.
-- Uses a new disposable household and rolls back all test changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION pg_temp.db03_reject_plan_movement() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind = 'log' AND NEW.household_id::text = current_setting('db03.test_household', true)
     AND current_setting('db03.reject_movement', true) = 'on' THEN
    RAISE EXCEPTION 'DB03 injected movement failure' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER db03_test_reject_plan_movement BEFORE INSERT ON public.household_items
FOR EACH ROW EXECUTE FUNCTION pg_temp.db03_reject_plan_movement();

DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  meal_id text := 'test-meal-' || gen_random_uuid();
  d date := (clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  plan_id text := 'plan:' || (d - 4)::text;
  short_id text := 'plan:' || (d - 3)::text;
  missing_id text := 'plan:' || (d - 2)::text;
  fail_id text := 'plan:' || (d - 1)::text;
  future_id text := 'plan:' || d::text;
  result jsonb;
  actual jsonb;
  movement_count bigint;
BEGIN
  IF has_function_privilege('anon', 'public.complete_meal_plan(uuid,text)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.complete_meal_plan(uuid,text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.complete_meal_plan(uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected RPC privileges';
  END IF;
  SELECT id INTO STRICT actor FROM auth.users LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);
  PERFORM set_config('db03.test_household', hid::text, true);
  PERFORM set_config('db03.reject_movement', 'off', true);
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES (hid, 'DB03 disposable plan tests', upper(substr(replace(gen_random_uuid()::text, '-', ''),1,10)), actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid, meal_id, 'meal', jsonb_build_object('id',meal_id,'name','Fictional stew','portions',9,'small',4)),
    (hid, plan_id, 'plan', jsonb_build_object('id',plan_id,'date',(d-4)::text,'mealId',meal_id,'portions',6,'done',false)),
    (hid, short_id, 'plan', jsonb_build_object('id',short_id,'date',(d-3)::text,'mealId',meal_id,'portions',5,'done',false)),
    (hid, missing_id, 'plan', jsonb_build_object('id',missing_id,'date',(d-2)::text,'mealId','missing-meal','portions',2,'done',false)),
    (hid, fail_id, 'plan', jsonb_build_object('id',fail_id,'date',(d-1)::text,'mealId',meal_id,'portions',1,'done',false)),
    (hid, future_id, 'plan', jsonb_build_object('id',future_id,'date',d::text,'mealId',meal_id,'portions',1,'done',false));

  result := public.complete_meal_plan(hid, future_id);
  IF result->>'status' IS DISTINCT FROM 'not_due' THEN RAISE EXCEPTION 'Future plan processed'; END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id=future_id;
  IF actual->'done' IS DISTINCT FROM 'false'::jsonb THEN RAISE EXCEPTION 'Future plan changed'; END IF;

  result := public.complete_meal_plan(hid, plan_id);
  IF result->>'status' IS DISTINCT FROM 'completed' OR (result->>'shortfall')::int IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'Normal completion failed'; END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id=meal_id;
  IF (actual->>'portions')::int IS DISTINCT FROM 3 OR (actual->>'small')::int IS DISTINCT FROM 3 THEN
    RAISE EXCEPTION 'M-first deduction failed'; END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id=plan_id;
  IF actual->'done' IS DISTINCT FROM 'true'::jsonb OR (actual#>>'{completion,deducted}')::int IS DISTINCT FROM 6 THEN
    RAISE EXCEPTION 'Plan was not completed'; END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id=result->>'movement_id';
  IF (actual->>'qty')::int IS DISTINCT FROM 6 THEN RAISE EXCEPTION 'Movement missing or incorrect'; END IF;
  result := public.complete_meal_plan(hid, plan_id);
  IF result->>'status' IS DISTINCT FROM 'already_completed' THEN RAISE EXCEPTION 'Replay failed'; END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id=meal_id;
  IF (actual->>'portions')::int IS DISTINCT FROM 3 THEN RAISE EXCEPTION 'Replay deducted portions again'; END IF;
  SELECT count(*) INTO movement_count FROM public.household_items WHERE household_id=hid AND kind='log';
  IF movement_count <> 1 THEN RAISE EXCEPTION 'Replay duplicated movement'; END IF;

  -- A movement insertion failure must roll back both stock and completion.
  PERFORM set_config('db03.reject_movement', 'on', true);
  BEGIN
    PERFORM public.complete_meal_plan(hid, fail_id);
    RAISE EXCEPTION 'Expected movement failure did not occur';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'DB03 injected movement failure' THEN RAISE; END IF;
  END;
  PERFORM set_config('db03.reject_movement', 'off', true);
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id=meal_id;
  IF (actual->>'portions')::int IS DISTINCT FROM 3 THEN RAISE EXCEPTION 'Failed operation deducted stock'; END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id=fail_id;
  IF actual->'done' IS DISTINCT FROM 'false'::jsonb THEN RAISE EXCEPTION 'Failed operation completed plan'; END IF;

  result := public.complete_meal_plan(hid, short_id);
  IF (result->>'shortfall')::int IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'Shortfall not recorded'; END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id=meal_id;
  IF (actual->>'portions')::int IS DISTINCT FROM 0 OR (actual->>'small')::int IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'Insufficient stock deduction incorrect'; END IF;
  result := public.complete_meal_plan(hid, missing_id);
  IF (result->>'shortfall')::int IS DISTINCT FROM 2 OR result->>'movement_id' IS NOT NULL THEN
    RAISE EXCEPTION 'Missing meal not handled'; END IF;
  SELECT count(*) INTO movement_count FROM public.household_items WHERE household_id=hid AND kind='log';
  IF movement_count <> 2 THEN RAISE EXCEPTION 'Unexpected movements'; END IF;

  PERFORM set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  BEGIN
    PERFORM public.complete_meal_plan(hid, fail_id);
    RAISE EXCEPTION 'Expected authorization failure';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RAISE NOTICE 'DB-03 meal planning SQL checks passed';
END;
$$;
ROLLBACK;
