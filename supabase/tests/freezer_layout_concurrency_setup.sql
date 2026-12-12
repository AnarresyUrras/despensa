-- FREEZER-01 (#71): dedicated test project only. Never run in production.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$
DECLARE
  hid constant uuid := 'f7100000-0000-4000-8000-000000000001';
  actor_a uuid;
  actor_b uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.households WHERE id = hid) THEN
    RAISE EXCEPTION 'Concurrency fixture already exists; inspect before retrying';
  END IF;
  SELECT id INTO STRICT actor_a FROM auth.users ORDER BY id LIMIT 1;
  SELECT id INTO STRICT actor_b FROM auth.users WHERE id <> actor_a ORDER BY id LIMIT 1;
  INSERT INTO public.households(id, name, join_code, created_by)
  VALUES (hid, 'FREEZER-01 fictional concurrency fixture',
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), actor_a);
  INSERT INTO public.household_members(household_id, user_id, role)
  VALUES (hid, actor_a, 'owner'), (hid, actor_b, 'member');
  INSERT INTO public.household_items(household_id, id, kind, data)
  VALUES (hid, 'freezer-layout:race', 'freezer_layout',
    '{"id":"freezer-layout:race","name":"Fictional freezer","levels":1,"rows":1,"columns":1,"compartments":[{"id":"freezer-box:race","name":"Box 1","level":0,"row":0,"column":0}]}'),
    (hid, 'freezer71-race-meal', 'meal',
    '{"id":"freezer71-race-meal","name":"Fictional soup","date":"2026-01-01","portions":0,"small":0,"location":"Fictional freezer","box":"freezer-box:race","ingredients":[],"recipeText":"Fictional recipe"}');
END;
$$;
COMMIT;
SELECT 'PASS: FREEZER-01 concurrency fixture created' AS result;
