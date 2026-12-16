-- Dedicated test database only. Fixtures and all mutations are rolled back.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $test$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  cook jsonb := '{"id":"cook:1","slot":1,"mealId":"meal","name":"Rice","instanceId":"first"}';
  ingredients jsonb := '[{"name":"Reis","qty":1000,"unit":"g"},{"name":"Reis","qty":150,"unit":"g"}]';
  request jsonb;
  receipt jsonb;
  actual jsonb;
  rejected boolean;
BEGIN
  SELECT id INTO STRICT actor FROM auth.users LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  INSERT INTO public.households(id,name,join_code,created_by) VALUES(hid,'COOK-01 disposable yield',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'rice','stock','{"id":"rice","name":"Reis","location":"Schrank 1","unit":"Packungen","closed":5,"opened":1,"packSize":500,"packUnit":"g","openedRemaining":150,"remainingEstimated":true}'),
    (hid,'meal','meal',jsonb_build_object('id','meal','name','Rice','date','2026-01-01','portions',0,'small',0,'ingredients','[]'::jsonb,'recipeServings',12,'recipeIngredients',ingredients)),
    (hid,'cook:1','cook',cook);
  request := jsonb_build_object('cook',cook,'medium',4,'small',0,'cookedServings',6,'expectedRecipeServings',12,'expectedRecipeIngredients',ingredients);
  -- Reject stale base yield, stale ingredients, non-positive and fractional yields.
  FOR actual IN SELECT value FROM jsonb_array_elements(jsonb_build_array(
    request||'{"expectedRecipeServings":4}'::jsonb,
    request||'{"expectedRecipeIngredients":[]}'::jsonb,
    request||'{"cookedServings":0}'::jsonb,
    request||'{"cookedServings":1.5}'::jsonb,
    request||'{"cookedServings":"6"}'::jsonb
  )) LOOP
    rejected := false;
    BEGIN
      PERFORM public.complete_cooking_with_yield(hid,gen_random_uuid(),actual);
    EXCEPTION WHEN SQLSTATE '22023' THEN rejected := true;
    END;
    IF NOT rejected THEN RAISE EXCEPTION 'Invalid yield accepted'; END IF;
  END LOOP;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='rice';
  IF actual->'closed' IS DISTINCT FROM '5'::jsonb THEN RAISE EXCEPTION 'Rejected operation changed stock'; END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='meal';
  IF actual->'portions' IS DISTINCT FROM '0'::jsonb THEN RAISE EXCEPTION 'Rejected operation changed frozen portions'; END IF;

  receipt := public.complete_cooking_with_yield(hid,op,request);
  IF receipt->'cookedServings' IS DISTINCT FROM '6'::jsonb OR receipt->'review' IS DISTINCT FROM '["Reis"]'::jsonb THEN
    RAISE EXCEPTION 'Wrong yield or partial-package review';
  END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='rice';
  IF actual->'closed' IS DISTINCT FROM '4'::jsonb OR actual->'opened' IS DISTINCT FROM '1'::jsonb OR actual->'openedRemaining' IS DISTINCT FROM '150'::jsonb THEN
    RAISE EXCEPTION 'Wrong scaled stock deduction';
  END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='meal';
  IF actual->'portions' IS DISTINCT FROM '4'::jsonb OR actual->'recipeServings' IS DISTINCT FROM '12'::jsonb OR actual->'recipeIngredients' IS DISTINCT FROM ingredients THEN
    RAISE EXCEPTION 'Frozen portions or recipe changed incorrectly';
  END IF;
  receipt := public.complete_cooking_with_yield(hid,op,request);
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Replay failed'; END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='rice';
  IF actual->'closed' IS DISTINCT FROM '4'::jsonb THEN RAISE EXCEPTION 'Replay deducted twice'; END IF;
  IF (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log')<>2 THEN RAISE EXCEPTION 'Unexpected movements'; END IF;
  -- Recook an empty recipe, doubling the recipe yield, but freezing just two portions.
  UPDATE public.household_items SET data=data||'{"portions":0,"small":0}'::jsonb WHERE household_id=hid AND id='meal';
  receipt := public.recook_meal_with_yield(hid,gen_random_uuid(),(request-'cook')||'{"mealId":"meal","cookedServings":24,"medium":2}'::jsonb);
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='rice';
  IF actual->'closed' IS DISTINCT FROM '0'::jsonb OR receipt->'cookedServings' IS DISTINCT FROM '24'::jsonb THEN RAISE EXCEPTION 'Recook scaling failed'; END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='meal';
  IF actual->'portions' IS DISTINCT FROM '2'::jsonb OR actual->'recipeIngredients' IS DISTINCT FROM ingredients THEN RAISE EXCEPTION 'Recook changed recipe'; END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: COOK-01 actual yield (fixtures rolled back)' AS result;
