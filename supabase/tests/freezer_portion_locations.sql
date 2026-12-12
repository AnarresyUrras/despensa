-- FREEZER-01 (#71): dedicated test project ONLY. All fixtures roll back.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
  large_layout jsonb := '{"id":"freezer-layout:a","name":"Large freezer","levels":1,"rows":1,"columns":1,"preferred":false,"compartments":[{"id":"freezer-box:a","name":"Box 1","level":0,"row":0,"column":0}]}';
  small_layout jsonb := '{"id":"freezer-layout:b","name":"Small freezer","levels":1,"rows":1,"columns":1,"preferred":true,"compartments":[{"id":"freezer-box:b","name":"Box 1","level":0,"row":0,"column":0}]}';
  other_layout jsonb := '{"id":"freezer-layout:other","name":"Other freezer","levels":1,"rows":1,"columns":1,"compartments":[{"id":"freezer-box:other","name":"Box 1","level":0,"row":0,"column":0}]}';
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  PERFORM set_config('freezer71.split_hid',hid::text,true);
  PERFORM set_config('freezer71.split_other',other_hid::text,true);
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'FREEZER-01 split fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (other_hid,'FREEZER-01 isolated fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'freezer-layout:a','freezer_layout',large_layout),
    (hid,'freezer-layout:b','freezer_layout',small_layout),
    (other_hid,'freezer-layout:other','freezer_layout',other_layout),
    (hid,'meal-test','meal','{"id":"meal-test","name":"Fictional stew","date":"2026-01-01","portions":10,"small":2,"location":"Large freezer","box":"freezer-box:a","photoPath":"fictional.jpg","pdfPath":"fictional.pdf","recipeText":"Test recipe","ingredients":[]}');
  IF has_function_privilege('anon','public.transfer_meal_portions(uuid,uuid,jsonb)','EXECUTE')
     OR has_function_privilege('service_role','public.transfer_meal_portions(uuid,uuid,jsonb)','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.transfer_meal_portions(uuid,uuid,jsonb)','EXECUTE')
     OR has_function_privilege('authenticated','public._freezer_read_locations(jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected transfer permissions';
  END IF;
END;
$$;

-- Helpers are private. Inspect their invariants as the SQL editor administrator.
DO $$
DECLARE
  malformed jsonb := '{"portions":4,"small":0,"location":"A","box":"freezer-box:a","portionLocations":[{"location":"A","box":"freezer-box:a","medium":1,"small":0},{"location":"B","box":"freezer-box:b","medium":2,"small":0}]}';
BEGIN
  BEGIN
    PERFORM public._freezer_read_locations(malformed);
    RAISE EXCEPTION 'Inconsistent distribution accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  malformed := jsonb_set(jsonb_set(malformed,'{portions}','3'),'{portionLocations,1,box}','"freezer-box:a"');
  BEGIN
    PERFORM public._freezer_read_locations(malformed);
    RAISE EXCEPTION 'Duplicate compartment accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
END;
$$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  hid uuid := current_setting('freezer71.split_hid')::uuid;
  other_hid uuid := current_setting('freezer71.split_other')::uuid;
  original jsonb;
  actual jsonb;
  request_data jsonb;
  receipt jsonb;
  operation_id uuid := gen_random_uuid();
  plan_day date := (clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date-1;
  plan_id text := 'plan:'||plan_day::text;
  plan_data jsonb;
  cook_data jsonb := '{"id":"cook:0","slot":0,"mealId":"meal-test","name":"Fictional stew","instanceId":"fictional"}';
BEGIN
  IF current_user<>'authenticated' OR auth.uid() IS NULL THEN RAISE EXCEPTION 'Unexpected test identity'; END IF;
  SELECT data INTO STRICT original FROM public.household_items WHERE household_id=hid AND id='meal-test';
  request_data := jsonb_build_object('id','meal-test','expectedLocations',
    '[{"location":"Large freezer","box":"freezer-box:a","medium":8,"small":2}]'::jsonb,
    'source','{"location":"Large freezer","box":"freezer-box:a"}'::jsonb,
    'destination','{"location":"Small freezer","box":"freezer-box:b"}'::jsonb,'medium',0,'small',2);
  receipt := public.transfer_meal_portions(hid,operation_id,request_data);
  IF receipt->'replayed' IS DISTINCT FROM 'false'::jsonb OR receipt->'records' IS DISTINCT FROM '[{"id":"meal-test","kind":"meal"}]'::jsonb THEN RAISE EXCEPTION 'Invalid transfer receipt'; END IF;
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='meal-test';
  IF actual-'portionLocations' IS DISTINCT FROM original OR actual->'portionLocations' IS DISTINCT FROM
    '[{"location":"Large freezer","box":"freezer-box:a","medium":8,"small":0},{"location":"Small freezer","box":"freezer-box:b","medium":0,"small":2}]'::jsonb THEN RAISE EXCEPTION 'Transfer changed the recipe or counts'; END IF;
  receipt := public.transfer_meal_portions(hid,operation_id,request_data);
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Transfer retry not replayed'; END IF;
  BEGIN
    PERFORM public.transfer_meal_portions(hid,operation_id,jsonb_set(request_data,'{small}','1'));
    RAISE EXCEPTION 'Changed retry accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  BEGIN
    PERFORM public.transfer_meal_portions(hid,gen_random_uuid(),request_data);
    RAISE EXCEPTION 'Stale transfer accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  RAISE NOTICE 'PASS: transfer preserves recipe and totals; replay and stale snapshot';

  request_data := request_data || jsonb_build_object('expectedLocations',actual->'portionLocations','medium',1,'small',0);
  BEGIN
    PERFORM public.transfer_meal_portions(hid,gen_random_uuid(),jsonb_set(request_data,'{destination,box}','"freezer-box:other"'));
    RAISE EXCEPTION 'Cross-household compartment accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.transfer_meal_portions(other_hid,gen_random_uuid(),request_data);
    RAISE EXCEPTION 'Cross-household transfer accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;
  BEGIN
    DELETE FROM public.household_items WHERE household_id=hid AND id='freezer-layout:b';
    RAISE EXCEPTION 'Occupied secondary freezer removed';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    UPDATE public.household_items SET data=data-'portionLocations' WHERE household_id=hid AND id='meal-test';
    RAISE EXCEPTION 'Legacy absolute update overwrote distribution';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    UPDATE public.household_items SET data=jsonb_set(data,'{preferred}','true') WHERE household_id=hid AND id='freezer-layout:a';
    SET CONSTRAINTS freezer_preference_unique IMMEDIATE;
    RAISE EXCEPTION 'Two preferred freezers accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  SET CONSTRAINTS freezer_preference_unique DEFERRED;
  RAISE NOTICE 'PASS: secondary occupancy, household isolation and preference uniqueness';

  -- Explicit M deduction must not consume S portions from the preferred freezer.
  PERFORM public.adjust_inventory_quantity(hid,gen_random_uuid(),'meal-test','M',-1);
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='meal-test';
  IF actual#>'{portionLocations,0,medium}' IS DISTINCT FROM '7'::jsonb OR actual#>'{portionLocations,1,small}' IS DISTINCT FROM '2'::jsonb THEN RAISE EXCEPTION 'Explicit size deduction wrong'; END IF;
  plan_data := jsonb_build_object('id',plan_id,'date',plan_day::text,'mealId','meal-test','mealName','Fictional stew','portions',2,'done',false);
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES(hid,plan_id,'plan',plan_data);
  operation_id := gen_random_uuid();
  receipt := public.complete_outbox_meal_plan(hid,operation_id,jsonb_build_object('planId',plan_id,'expected',plan_data));
  IF receipt->>'status' IS DISTINCT FROM 'completed' OR receipt->'shortfall' IS DISTINCT FROM '0'::jsonb THEN RAISE EXCEPTION 'Plan completion failed'; END IF;
  receipt := public.complete_outbox_meal_plan(hid,operation_id,jsonb_build_object('planId',plan_id,'expected',plan_data));
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Plan replay failed'; END IF;
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='meal-test';
  IF actual ? 'portionLocations' OR actual->'portions' IS DISTINCT FROM '7'::jsonb OR actual->'small' IS DISTINCT FROM '0'::jsonb OR actual->>'box' IS DISTINCT FROM 'freezer-box:a' THEN RAISE EXCEPTION 'Preferred S portions were not consumed first'; END IF;
  RAISE NOTICE 'PASS: explicit size deduction, preferred automatic deduction and collapse';

  request_data := request_data || jsonb_build_object('expectedLocations','[{"location":"Large freezer","box":"freezer-box:a","medium":7,"small":0}]'::jsonb,'medium',2,'small',0);
  PERFORM public.transfer_meal_portions(hid,gen_random_uuid(),request_data);
  PERFORM public.adjust_inventory_quantity(hid,gen_random_uuid(),'meal-test','S',1);
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES(hid,'cook:0','cook',cook_data);
  PERFORM public.complete_cooking(hid,gen_random_uuid(),jsonb_build_object('cook',cook_data,'medium',2,'small',1));
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='meal-test';
  IF actual->'portions' IS DISTINCT FROM '11'::jsonb OR actual->'small' IS DISTINCT FROM '2'::jsonb OR actual#>'{portionLocations,0,medium}' IS DISTINCT FROM '7'::jsonb OR actual#>'{portionLocations,0,small}' IS DISTINCT FROM '2'::jsonb THEN RAISE EXCEPTION 'Replenishment did not preserve distribution'; END IF;
  PERFORM public.edit_inventory_item(hid,gen_random_uuid(),'{"id":"meal-test","kind":"meal","expected":{"portions":11,"small":2},"changes":{"portions":8,"small":1}}');
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='meal-test';
  IF actual ? 'portionLocations' OR actual IS DISTINCT FROM original||'{"portions":8,"small":1}'::jsonb THEN RAISE EXCEPTION 'Correction lost recipe metadata or quantities'; END IF;
  DELETE FROM public.household_items WHERE household_id=hid AND id='freezer-layout:b';
  IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id='freezer-layout:b') THEN RAISE EXCEPTION 'Empty freezer deletion failed'; END IF;
  RAISE NOTICE 'PASS: additions, cooking, corrections and empty freezer removal';
END;
$$;
SET CONSTRAINTS freezer_preference_unique IMMEDIATE;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: FREEZER-01 portion locations and server workflows (fixtures rolled back)' AS result;
