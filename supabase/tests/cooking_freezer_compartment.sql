-- Dedicated test database only. All fixtures and mutations are rolled back.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $fixtures$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
  ing jsonb := '[{"name":"Reis","qty":1000,"unit":"g"}]';
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM set_config('bug149.hid',hid::text,true);
  PERFORM set_config('bug149.other_hid',other_hid::text,true);
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'BUG-149 fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (other_hid,'BUG-149 isolated fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'freezer-layout:a','freezer_layout','{"id":"freezer-layout:a","name":"Large freezer","levels":1,"rows":1,"columns":1,"preferred":true,"compartments":[{"id":"freezer-box:a","name":"Box 1","level":0,"row":0,"column":0}]}'),
    (hid,'freezer-layout:b','freezer_layout','{"id":"freezer-layout:b","name":"Small freezer","levels":1,"rows":1,"columns":1,"preferred":false,"initialFreezing":true,"compartments":[{"id":"freezer-box:b","name":"Box 1","level":0,"row":0,"column":0}]}'),
    (other_hid,'freezer-layout:other','freezer_layout','{"id":"freezer-layout:other","name":"Other freezer","levels":1,"rows":1,"columns":1,"compartments":[{"id":"freezer-box:other","name":"Box 1","level":0,"row":0,"column":0}]}'),
    (hid,'rice','stock','{"id":"rice","name":"Reis","location":"Schrank 1","unit":"Packungen","closed":5,"opened":0,"packSize":500,"packUnit":"g"}'),
    (hid,'meal','meal',jsonb_build_object('id','meal','name','Rice','date','2026-01-01','portions',2,'small',0,'location','Large freezer','box','freezer-box:a','ingredients','[]'::jsonb,'recipeServings',4,'recipeIngredients',ing)),
    (hid,'empty','meal',jsonb_build_object('id','empty','name','Empty recipe','date','2026-01-01','portions',0,'small',0,'location','Large freezer','box','freezer-box:a','ingredients','[]'::jsonb,'recipeServings',4,'recipeIngredients',ing)),
    (hid,'cook:1','cook','{"id":"cook:1","slot":1,"mealId":"meal","name":"Rice","instanceId":"fictional"}'),
    (hid,'missing-recipe','meal',jsonb_build_object('id','missing-recipe','name','Unrecorded ingredient recipe','date','2026-01-01','portions',0,'small',0,'location','Large freezer','box','freezer-box:a','ingredients','[]'::jsonb,'recipeServings',4,'recipeIngredients','[{"name":"Unrecorded ingredient","qty":1000,"unit":"g"}]'::jsonb)),
    (hid,'cook:2','cook','{"id":"cook:2","slot":2,"mealId":"missing-recipe","name":"Unrecorded ingredient recipe","instanceId":"fictional-missing"}');
  BEGIN
    UPDATE public.household_items SET data=data||'{"initialFreezing":true}'::jsonb
    WHERE household_id=hid AND id='freezer-layout:a';
    SET CONSTRAINTS freezer_initial_freezing_unique IMMEDIATE;
    RAISE EXCEPTION 'Duplicate initial freezing preference accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  SET CONSTRAINTS freezer_initial_freezing_unique DEFERRED;
  IF has_function_privilege('anon','public.complete_cooking_with_compartment(uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('service_role','public.recook_meal_with_compartment(uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('authenticated','public._freezer_add_locations_at(jsonb,jsonb,numeric,numeric)','EXECUTE')
    OR NOT has_function_privilege('authenticated','public.complete_cooking_with_compartment(uuid,uuid,jsonb)','EXECUTE')
    OR NOT has_function_privilege('authenticated','public.recook_meal_with_compartment(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Invalid cooking destination permissions';
  END IF;
END;
$fixtures$;
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  hid uuid := current_setting('bug149.hid')::uuid;
  other_hid uuid := current_setting('bug149.other_hid')::uuid;
  op uuid := gen_random_uuid();
  cook jsonb;
  ing jsonb := '[{"name":"Reis","qty":1000,"unit":"g"}]';
  request jsonb;
  invalid jsonb;
  receipt jsonb;
  actual jsonb;
  original jsonb;
  rejected boolean;
  stock_before jsonb;
BEGIN
  SELECT data INTO STRICT cook FROM public.household_items WHERE household_id=hid AND id='cook:1';
  SELECT data INTO STRICT original FROM public.household_items WHERE household_id=hid AND id='meal';
  request := jsonb_build_object('cook',cook,'medium',2,'small',1,'cookedServings',6,'expectedRecipeServings',4,
    'expectedRecipeIngredients',ing,'freezerLayoutId','freezer-layout:b','freezerBoxId','freezer-box:b');
  FOR invalid IN SELECT value FROM jsonb_array_elements(jsonb_build_array(
    request-'freezerBoxId', request-'freezerLayoutId',
    request||'{"freezerBoxId":"freezer-box:a"}'::jsonb,
    request||'{"freezerBoxId":"freezer-box:other"}'::jsonb,
    request||'{"freezerBoxId":"freezer-box:missing"}'::jsonb, request||'{"freezerLayoutId":"freezer-layout:missing"}'::jsonb,
    request||'{"freezerLayoutId":"freezer-layout:other"}'::jsonb,
    request||'{"freezerLayoutId":42}'::jsonb, request||'{"medium":0,"small":0}'::jsonb
  )) LOOP
    rejected := false;
    BEGIN
      PERFORM public.complete_cooking_with_compartment(hid,gen_random_uuid(),invalid);
    EXCEPTION WHEN SQLSTATE '22023' THEN rejected := true;
    END;
    IF NOT rejected THEN RAISE EXCEPTION 'Invalid destination accepted'; END IF;
  END LOOP;
  BEGIN
    PERFORM public.complete_cooking_with_compartment(other_hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Cross-household operation accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='meal';
  IF actual IS DISTINCT FROM original
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='rice') IS DISTINCT FROM '5'::jsonb
    OR NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id='cook:1')
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND kind='log') THEN
    RAISE EXCEPTION 'Rejected destination changed inventory or cooking plan';
  END IF;

  receipt := public.complete_cooking_with_compartment(hid,op,request);
  IF receipt->>'freezerBoxId' IS DISTINCT FROM 'freezer-box:b'
    OR receipt->>'freezerLayoutId' IS DISTINCT FROM 'freezer-layout:b'
    OR receipt->'cookedServings' IS DISTINCT FROM '6'::jsonb
    OR receipt->'replayed' IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'Incorrect destination or yield receipt';
  END IF;
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='meal';
  IF actual->'portions' IS DISTINCT FROM '5'::jsonb OR actual->'small' IS DISTINCT FROM '1'::jsonb
    OR actual->'portionLocations' IS DISTINCT FROM '[{"location":"Large freezer","box":"freezer-box:a","medium":2,"small":0},{"location":"Small freezer","box":"freezer-box:b","medium":2,"small":1}]'::jsonb
    OR actual->'recipeIngredients' IS DISTINCT FROM ing OR actual->'recipeServings' IS DISTINCT FROM '4'::jsonb THEN
    RAISE EXCEPTION 'Existing portions, destination or original recipe changed incorrectly';
  END IF;
  IF (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='rice') IS DISTINCT FROM '2'::jsonb
    OR (SELECT data->>'location' FROM public.household_items WHERE household_id=hid AND kind='log' AND data->>'scope'='freezer') IS DISTINCT FROM 'Small freezer'
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id='cook:1') THEN
    RAISE EXCEPTION 'Cooking completion did not update inventory, movement or planning correctly';
  END IF;
  receipt := public.complete_cooking_with_compartment(hid,op,request);
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb OR receipt->>'freezerLayoutId' IS DISTINCT FROM 'freezer-layout:b'
    OR receipt->>'freezerBoxId' IS DISTINCT FROM 'freezer-box:b'
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='rice') IS DISTINCT FROM '2'::jsonb
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log')<>2 THEN
    RAISE EXCEPTION 'Destination retry changed inventory or lost receipt';
  END IF;

  receipt := public.recook_meal_with_compartment(hid,gen_random_uuid(),(request-'cook')||'{"mealId":"empty","medium":1,"small":0,"cookedServings":2}'::jsonb);
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='empty';
  IF receipt->>'freezerBoxId' IS DISTINCT FROM 'freezer-box:b'
    OR receipt->>'freezerLayoutId' IS DISTINCT FROM 'freezer-layout:b'
    OR actual->>'location' IS DISTINCT FROM 'Small freezer' OR actual->>'box' IS DISTINCT FROM 'freezer-box:b'
    OR actual->'portions' IS DISTINCT FROM '1'::jsonb OR actual ? 'portionLocations' THEN
    RAISE EXCEPTION 'Recook destination not stored canonically';
  END IF;
  -- Cooking is valid even when none of its ingredients were recorded in stock.
  SELECT data INTO STRICT stock_before FROM public.household_items WHERE household_id=hid AND id='rice';
  SELECT data INTO STRICT cook FROM public.household_items WHERE household_id=hid AND id='cook:2';
  receipt := public.complete_cooking_with_compartment(hid,gen_random_uuid(),
    jsonb_build_object('cook',cook,'medium',2,'small',0,'cookedServings',2,'expectedRecipeServings',4,
      'expectedRecipeIngredients','[{"name":"Unrecorded ingredient","qty":1000,"unit":"g"}]'::jsonb,
      'freezerLayoutId','freezer-layout:b','freezerBoxId','freezer-box:b'));
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='missing-recipe';
  IF receipt->>'freezerBoxId' IS DISTINCT FROM 'freezer-box:b'
    OR actual->'portions' IS DISTINCT FROM '2'::jsonb
    OR actual->>'box' IS DISTINCT FROM 'freezer-box:b'
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id='cook:2')
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id='rice') IS DISTINCT FROM stock_before THEN
    RAISE EXCEPTION 'Unrecorded ingredients prevented cooking or changed unrelated inventory';
  END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: BUG-149 freezer destination (fixtures rolled back)' AS result;
