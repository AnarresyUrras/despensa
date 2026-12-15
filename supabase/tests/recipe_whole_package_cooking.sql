-- Run only in the dedicated test database; all fixture changes roll back.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  cook jsonb := '{"id":"cook:1","slot":1,"mealId":"meal","name":"Rice","instanceId":"first"}';
  request jsonb;
  receipt jsonb;
  actual jsonb;
BEGIN
  SELECT id INTO STRICT actor FROM auth.users LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  INSERT INTO public.households(id,name,join_code,created_by) VALUES(hid,'RECIPE-03 disposable cooking',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'rice','stock','{"id":"rice","name":"Reis","location":"Schrank 1","unit":"Packungen","closed":3,"opened":1,"packSize":500,"packUnit":"g","openedRemaining":200,"remainingEstimated":true}'),
    (hid,'meal','meal','{"id":"meal","name":"Rice","date":"2026-01-01","portions":0,"small":0,"ingredients":[],"recipeIngredients":[{"name":"Reis","qty":1,"unit":"kg"},{"name":"Reis","qty":150,"unit":"g"}]}'),
    (hid,'cook:1','cook',cook);
  request := jsonb_build_object('cook',cook,'medium',0,'small',0);
  receipt := public.complete_cooking(hid,op,request);
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='rice';
  IF actual->'closed' IS DISTINCT FROM '1'::jsonb THEN RAISE EXCEPTION 'Structured recipe did not deduct whole packages'; END IF;
  IF actual->'opened' IS DISTINCT FROM '1'::jsonb OR actual->'openedRemaining' IS DISTINCT FROM '200'::jsonb THEN RAISE EXCEPTION 'Opened packages changed'; END IF;
  IF receipt->'review' IS DISTINCT FROM '["Reis"]'::jsonb THEN RAISE EXCEPTION 'Missing review for partial quantity'; END IF;
  receipt := public.complete_cooking(hid,op,request);
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Replay failed'; END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='rice';
  IF actual->'closed' IS DISTINCT FROM '1'::jsonb THEN RAISE EXCEPTION 'Replay deducted twice'; END IF;
  IF (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log')<>1 THEN RAISE EXCEPTION 'Incorrect movement count'; END IF;
  -- Change only the commercial size. The same recipe must now use one package.
  UPDATE public.household_items SET data=data||'{"closed":3,"packSize":1000}'::jsonb WHERE household_id=hid AND id='rice';
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES(hid,'cook:1','cook',cook);
  PERFORM public.complete_cooking(hid,gen_random_uuid(),request);
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='rice';
  IF actual->'closed' IS DISTINCT FROM '2'::jsonb THEN RAISE EXCEPTION 'Commercial size change not respected'; END IF;
END;
$$;
ROLLBACK;
SELECT 'PASS: RECIPE-03 dynamic whole-package cooking (fixtures rolled back)' AS result;
