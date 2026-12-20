-- Run only on a disposable database with a fictional Auth account.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $test$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  before_type jsonb := '{"small":0,"portions":4,"freezerItemType":""}';
  existing jsonb := '{"id":"fixture-tk-peas","name":"Fictional frozen peas","date":"2026-01-01","portions":4,"small":0,"location":"Gefrierschrank","ingredients":[]}';
  actual jsonb;
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households (id,name,join_code,created_by) VALUES
    (hid,'Fictional freezer',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members (household_id,user_id,role) VALUES (hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES (hid,'fixture-tk-peas','meal',existing);
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);

  PERFORM public.edit_inventory_item(hid,gen_random_uuid(),jsonb_build_object(
    'kind','meal','id','fixture-tk-peas','expected',before_type,'changes','{"freezerItemType":"ingredient"}'::jsonb));
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='fixture-tk-peas';
  IF actual IS DISTINCT FROM (existing || '{"freezerItemType":"ingredient"}'::jsonb) THEN
    RAISE EXCEPTION 'Classification rewrote unrelated fields';
  END IF;

  BEGIN
    PERFORM public.edit_inventory_item(hid,gen_random_uuid(),jsonb_build_object(
      'kind','meal','id','fixture-tk-peas','expected',before_type,'changes','{"freezerItemType":"meal"}'::jsonb));
    RAISE EXCEPTION 'Stale classification accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  BEGIN
    PERFORM public.edit_inventory_item(hid,gen_random_uuid(),jsonb_build_object(
      'kind','meal','id','fixture-tk-peas','expected',before_type || '{"freezerItemType":"ingredient"}'::jsonb,
      'changes','{"freezerItemType":"anything"}'::jsonb));
    RAISE EXCEPTION 'Unknown classification accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  BEGIN
    PERFORM public.recook_meal(hid,gen_random_uuid(),'{"mealId":"fixture-tk-peas","medium":1,"small":0}'::jsonb);
    RAISE EXCEPTION 'Ingredient went through recook';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  PERFORM public.create_cooked_meal(hid,gen_random_uuid(),'{"meal":{"id":"fixture-tk-new","name":"Fictional plain beans","date":"2026-01-01","portions":2,"small":0,"freezerItemType":"ingredient","ingredients":[]}}'::jsonb);
  IF NOT EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid AND id='fixture-tk-new'
      AND data->>'freezerItemType'='ingredient' AND data->'portions'='2'::jsonb) THEN
    RAISE EXCEPTION 'New frozen ingredient was not stored';
  END IF;
  IF EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid AND kind='stock') THEN
    RAISE EXCEPTION 'Classification touched pantry stock';
  END IF;

  PERFORM public.edit_inventory_item(hid,gen_random_uuid(),jsonb_build_object(
    'kind','meal','id','fixture-tk-peas','expected',before_type || '{"freezerItemType":"ingredient"}'::jsonb,
    'changes','{"freezerItemType":"meal"}'::jsonb));
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'cook:1','cook','{"id":"cook:1","slot":1,"mealId":"fixture-tk-peas"}'::jsonb);
  BEGIN
    PERFORM public.edit_inventory_item(hid,gen_random_uuid(),jsonb_build_object(
      'kind','meal','id','fixture-tk-peas','expected',before_type || '{"freezerItemType":"meal"}'::jsonb,
      'changes','{"freezerItemType":"ingredient"}'::jsonb));
    RAISE EXCEPTION 'An active planned meal was silently reclassified';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
END
$test$;

ROLLBACK;
SELECT 'PASS: freezer item classification, unchanged portions, guarded edit and plan safety' AS result;
