BEGIN;
SET LOCAL lock_timeout = '5s';
SET CONSTRAINTS shopping_reconcile_decisions IMMEDIATE;
DO $test$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  recipe jsonb := '{"id":"m1","name":"Rice","portions":0,"ingredients":[{"stockId":"s1","name":"Reis","qty":3},{"name":"Salt","qty":1}]}';
  actual numeric;
BEGIN
  SELECT id INTO STRICT actor FROM auth.users LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);
  INSERT INTO public.households(id,name,join_code,created_by) VALUES(hid,'Fictional recipe shopping',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'s1','stock','{"id":"s1","name":"Reis","closed":1,"opened":0,"min":2,"unit":"Packungen"}'),
    (hid,'m1','meal',recipe),
    (hid,'cook:1','cook','{"id":"cook:1","mealId":"m1","slot":1}');
  SELECT quantity INTO actual FROM public._shopping_requirements_for_checks(hid) WHERE requirement_id='auto:s1';
  IF actual IS DISTINCT FROM 4::numeric THEN RAISE EXCEPTION 'Legacy requirement changed'; END IF;
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'check:auto:s1','shopping','{"id":"check:auto:s1","checkedFor":"auto:s1","decisionToken":"first","name":"Reis","qty":4,"unit":"Packungen","auto":true,"done":false}'),
    (hid,'check:rez:salt','shopping','{"id":"check:rez:salt","checkedFor":"rez:salt","decisionToken":"salt","name":"Salt","qty":1,"unit":null,"auto":true,"done":false}');
  UPDATE public.household_items SET data=recipe || '{"recipeIngredients":[{"name":"Reis","qty":750,"unit":"g"}]}'::jsonb WHERE household_id=hid AND id='m1';
  SELECT quantity INTO actual FROM public._shopping_requirements_for_checks(hid) WHERE requirement_id='auto:s1';
  IF actual IS DISTINCT FROM 1::numeric OR EXISTS (SELECT 1 FROM public._shopping_requirements_for_checks(hid) WHERE requirement_id='rez:salt') THEN
    RAISE EXCEPTION 'Structured recipe still generates legacy requirements';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid AND id='check:rez:salt' AND data->'invalidated'='true'::jsonb) THEN
    RAISE EXCEPTION 'Obsolete free check not invalidated';
  END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: RECIPE-03 legacy shopping separation' AS result;
