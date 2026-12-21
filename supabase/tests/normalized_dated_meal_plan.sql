-- Isolated PostgreSQL regression with fictional data; all changes roll back.
BEGIN;
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  peer_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  berlin_day date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  day_1 text := (berlin_day+1)::text;
  day_2 text := (berlin_day+2)::text;
  history_day text := (berlin_day-4)::text;
  first_id text := 'plan:'||day_1;
  meal jsonb := '{"id":"fixture-soup","name":"Fixture soup","date":"2026-01-08","portions":4,"small":2,"location":"Large freezer","box":"","ingredients":[]}';
  other_meal jsonb := '{"id":"fixture-stew","name":"Fixture stew","date":"2026-01-08","portions":2,"small":0,"location":"Large freezer","box":"","ingredients":[]}';
  history jsonb := jsonb_build_object('id','plan:'||history_day,'date',history_day,'mealId','fixture-soup',
    'mealName','Fixture soup','portions',12,'done',true);
  request jsonb := jsonb_build_object('date',day_1,'mealId','fixture-soup','portions',3,'expected',NULL);
  second jsonb := request||jsonb_build_object('date',day_2,'portions',2);
  receipt jsonb;
  first jsonb;
  changed jsonb;
BEGIN
  INSERT INTO auth.users(id,aud,role,email)
    VALUES(owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
          (peer_id,'authenticated','authenticated',peer_id||'@example.invalid'),
          (outsider_id,'authenticated','authenticated',outsider_id||'@example.invalid');
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(hid,'Dated plan fictional fixture',upper(substr(replace(hid::text,'-',''),1,10)),owner_id);
  INSERT INTO public.household_members(household_id,user_id,role)
    VALUES(hid,owner_id,'owner'),(hid,peer_id,'member');
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.set_normalized_dated_meal_plan(hid,op,request);
    RAISE EXCEPTION 'V1 call succeeded';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
  RESET ROLE;

  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'fixture-soup','meal',meal),(hid,'fixture-stew','meal',other_meal),
    (hid,'fixture-ingredient','meal','{"id":"fixture-ingredient","name":"Fixture ingredient","date":"2026-01-08","portions":4,"small":0,"location":"","box":"","ingredients":[],"freezerItemType":"ingredient"}'),
    (hid,history->>'id','plan',history),
    (hid,'cook:1','cook','{"id":"cook:1","slot":1,"mealId":"fixture-stew","name":"Fixture stew"}');
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;

  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.set_normalized_dated_meal_plan(hid,op,request);
    RAISE EXCEPTION 'Nonmember reserved stock';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  BEGIN
    PERFORM public.set_normalized_dated_meal_plan(hid,op,request||'{"date":"2027-02-31"}'::jsonb);
    RAISE EXCEPTION 'Impossible date was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.set_normalized_dated_meal_plan(hid,op,request||'{"mealId":"fixture-ingredient"}'::jsonb);
    RAISE EXCEPTION 'Ingredient was booked as a dish';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  receipt := public.set_normalized_dated_meal_plan(hid,op,request);
  IF receipt->'records' IS DISTINCT FROM jsonb_build_array(jsonb_build_object('id',first_id,'kind','plan'))
    OR public.set_normalized_dated_meal_plan(hid,op,request) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Unexpected save receipt or replay';
  END IF;

  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  SELECT data INTO STRICT first FROM public.household_items WHERE household_id=hid AND id=first_id;
  IF first->>'reservationToken' IS DISTINCT FROM op::text OR first->'portions' IS DISTINCT FROM '3'::jsonb THEN
    RAISE EXCEPTION 'First plan did not persist for the peer';
  END IF;
  BEGIN
    PERFORM public.set_normalized_dated_meal_plan(hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'An occupied day was overwritten';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.set_normalized_dated_meal_plan(hid,gen_random_uuid(),second);
    RAISE EXCEPTION 'Portions were overbooked';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  -- The peer can edit their own existing date without counting the old reservation twice.
  PERFORM public.set_normalized_dated_meal_plan(hid,gen_random_uuid(),request||jsonb_build_object('expected',first,'portions',4));
  SELECT data INTO STRICT changed FROM public.household_items WHERE household_id=hid AND id=first_id;
  BEGIN
    PERFORM public.set_normalized_dated_meal_plan(hid,gen_random_uuid(),
      request||jsonb_build_object('mealId',NULL,'portions',NULL,'expected',first));
    RAISE EXCEPTION 'A stale remove succeeded';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  PERFORM public.set_normalized_dated_meal_plan(hid,gen_random_uuid(),
    request||jsonb_build_object('mealId','fixture-stew','portions',2,'expected',changed));
  PERFORM public.set_normalized_dated_meal_plan(hid,gen_random_uuid(),second);
  SELECT data INTO STRICT changed FROM public.household_items WHERE household_id=hid AND id=first_id;
  PERFORM public.set_normalized_dated_meal_plan(hid,gen_random_uuid(),
    request||jsonb_build_object('mealId',NULL,'portions',NULL,'expected',changed));
  RESET ROLE;
  IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id=first_id)
    OR NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id='plan:'||day_2 AND data->'portions'='2')
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id='fixture-soup') IS DISTINCT FROM meal
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id='fixture-stew') IS DISTINCT FROM other_meal
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=history->>'id') IS DISTINCT FROM history
    OR NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id='cook:1')
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND kind='log')
    OR EXISTS(SELECT 1 FROM public.household_storage_v2_transactions WHERE household_id=hid)
    OR has_function_privilege('anon','public.set_normalized_dated_meal_plan(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected stock, history, weekly slot, marker or grants';
  END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: v2 dated meal plan reservations' AS result;
