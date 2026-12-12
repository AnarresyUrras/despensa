-- FREEZER-01 (#71): dedicated test project ONLY. Never run in production.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$
DECLARE
  hid constant uuid := 'f7100000-0000-4000-8000-000000000101';
  actor_a uuid;
  actor_b uuid;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households WHERE id=hid) THEN
    RAISE EXCEPTION 'Fixture already exists; inspect before retrying';
  END IF;
  SELECT id INTO STRICT actor_a FROM auth.users ORDER BY id LIMIT 1;
  SELECT id INTO STRICT actor_b FROM auth.users WHERE id<>actor_a ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(hid,'FREEZER-01 fictional portion concurrency fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor_a);
  INSERT INTO public.household_members(household_id,user_id,role)
    VALUES(hid,actor_a,'owner'),(hid,actor_b,'member');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'freezer-layout:race-large','freezer_layout','{"id":"freezer-layout:race-large","name":"Large freezer","levels":1,"rows":1,"columns":1,"preferred":false,"compartments":[{"id":"freezer-box:race-large","name":"Box 1","level":0,"row":0,"column":0}]}'::jsonb),
    (hid,'freezer-layout:race-small','freezer_layout','{"id":"freezer-layout:race-small","name":"Small freezer","levels":1,"rows":1,"columns":1,"preferred":true,"compartments":[{"id":"freezer-box:race-small","name":"Box 1","level":0,"row":0,"column":0}]}'::jsonb),
    (hid,'race-meal-1','meal','{"id":"race-meal-1","name":"Fictional stew","date":"2026-01-01","portions":10,"small":2,"location":"Large freezer","box":"freezer-box:race-large","recipeText":"Fictional recipe","ingredients":[],"photoPath":"fictional.jpg","pdfPath":"fictional.pdf"}'::jsonb),
    (hid,'race-meal-2','meal','{"id":"race-meal-2","name":"Fictional stew","date":"2026-01-01","portions":10,"small":2,"location":"Large freezer","box":"freezer-box:race-large","recipeText":"Fictional recipe","ingredients":[],"photoPath":"fictional.jpg","pdfPath":"fictional.pdf"}'::jsonb);
END;
$$;
COMMIT;
SELECT 'PASS: Portion concurrency fixtures created' AS result;
