-- FREEZER-01 (#71): dedicated test project only. All fixtures roll back.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  PERFORM set_config('freezer71.hid', hid::text, true);
  PERFORM set_config('freezer71.other_hid', other_hid::text, true);
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', actor, 'role', 'authenticated')::text, true);
  INSERT INTO public.households(id, name, join_code, created_by) VALUES
    (hid, 'FREEZER-01 fictional fixture', upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), actor),
    (other_hid, 'FREEZER-01 other fictional fixture', upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), actor);
  INSERT INTO public.household_members(household_id, user_id, role) VALUES (hid, actor, 'owner');
  INSERT INTO public.household_items(household_id, id, kind, data) VALUES
    (other_hid, 'freezer-layout:other', 'freezer_layout',
     '{"id":"freezer-layout:other","name":"Other freezer","levels":1,"rows":1,"columns":1,"compartments":[{"id":"freezer-box:other","name":"Box 1","level":0,"row":0,"column":0}]}');
END;
$$;

CREATE FUNCTION pg_temp.freezer71_payload(p_id text, p_kind text, p_expected jsonb, p_next jsonb)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('changes', jsonb_build_array(jsonb_build_object(
    'id', p_id, 'kind', p_kind, 'expected', p_expected, 'next', p_next
  )));
$$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  hid uuid := current_setting('freezer71.hid')::uuid;
  other_hid uuid := current_setting('freezer71.other_hid')::uuid;
  lid text := 'freezer-layout:test';
  original jsonb := '{"id":"freezer-layout:test","name":"Test freezer","levels":1,"rows":1,"columns":2,"compartments":[{"id":"freezer-box:a","name":"Box 1","level":0,"row":0,"column":0},{"id":"freezer-box:b","name":"Box 2","level":0,"row":0,"column":1}]}';
  renamed jsonb;
  shrunk jsonb;
  malformed jsonb;
  meal jsonb := '{"id":"meal-test","name":"Test soup","portions":3,"small":1,"date":"2026-01-01","location":"Test freezer","box":"freezer-box:b","ingredients":[],"recipeText":"Test recipe"}';
  empty_recipe jsonb := '{"id":"empty-test","name":"Empty recipe","portions":0,"small":0,"date":"2026-01-01","location":"Test freezer","box":"freezer-box:b","ingredients":[]}';
  receipt jsonb;
  actual jsonb;
  op uuid := gen_random_uuid();
  refill_op uuid := gen_random_uuid();
BEGIN
  IF current_user <> 'authenticated' OR auth.uid() IS NULL THEN RAISE EXCEPTION 'Unexpected test identity'; END IF;

  receipt := public.apply_household_mutation(hid, op, pg_temp.freezer71_payload(lid, 'freezer_layout', NULL, original));
  IF receipt->'replayed' IS DISTINCT FROM 'false'::jsonb THEN RAISE EXCEPTION 'Create receipt invalid'; END IF;
  receipt := public.apply_household_mutation(hid, op, pg_temp.freezer71_payload(lid, 'freezer_layout', NULL, original));
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Retry did not replay'; END IF;
  RAISE NOTICE 'PASS: shared layout creation and replay';

  -- A malformed layout must not reach the shared household snapshot.
  malformed := jsonb_set(original, '{compartments,1,id}', '"freezer-box:a"'::jsonb);
  BEGIN
    PERFORM public.apply_household_mutation(hid, gen_random_uuid(), pg_temp.freezer71_payload(lid, 'freezer_layout', original, malformed));
    RAISE EXCEPTION 'Duplicate compartment accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  RAISE NOTICE 'PASS: invalid layout rejected';

  -- Exercise the existing direct write path as well as the RPC path.
  INSERT INTO public.household_items(household_id, id, kind, data) VALUES
    (hid, 'meal-test', 'meal', meal), (hid, 'empty-test', 'meal', empty_recipe),
    (hid, 'legacy-test', 'meal', '{"id":"legacy-test","name":"Legacy soup","portions":2,"small":0,"box":"Box 7"}');
  renamed := jsonb_set(original, '{compartments,1,name}', '"Suppen"'::jsonb);
  PERFORM public.apply_household_mutation(hid, gen_random_uuid(), pg_temp.freezer71_payload(lid, 'freezer_layout', original, renamed));
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id = hid AND id = 'meal-test';
  IF actual IS DISTINCT FROM meal THEN RAISE EXCEPTION 'Renaming changed the meal'; END IF;
  RAISE NOTICE 'PASS: rename preserves the entire meal';

  shrunk := jsonb_set(jsonb_set(renamed, '{columns}', '1'), '{compartments}', jsonb_build_array(renamed->'compartments'->0));
  BEGIN
    PERFORM public.apply_household_mutation(hid, gen_random_uuid(), pg_temp.freezer71_payload(lid, 'freezer_layout', renamed, shrunk));
    RAISE EXCEPTION 'Occupied compartment removal accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  BEGIN
    DELETE FROM public.household_items WHERE household_id = hid AND id = lid;
    RAISE EXCEPTION 'Occupied freezer deletion accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  RAISE NOTICE 'PASS: occupied compartment and freezer removal rejected';

  -- Move through the current inventory edit RPC; preserve all other fields.
  PERFORM public.edit_inventory_item(hid, gen_random_uuid(), jsonb_build_object(
    'kind', 'meal', 'id', 'meal-test',
    'expected', jsonb_build_object('portions', 3, 'small', 1, 'box', 'freezer-box:b'),
    'changes', jsonb_build_object('box', 'freezer-box:a')));
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id = hid AND id = 'meal-test';
  IF actual IS DISTINCT FROM jsonb_set(meal, '{box}', '"freezer-box:a"') THEN RAISE EXCEPTION 'Move changed unrelated meal fields'; END IF;
  PERFORM public.apply_household_mutation(hid, gen_random_uuid(), pg_temp.freezer71_payload(lid, 'freezer_layout', renamed, shrunk));
  RAISE NOTICE 'PASS: whole meal move permits removal of the emptied box';

  BEGIN
    PERFORM public.adjust_inventory_quantity(hid, refill_op, 'empty-test', 'M', 1);
    RAISE EXCEPTION 'Replenishment of a removed compartment accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id = hid AND id = 'empty-test';
  IF actual IS DISTINCT FROM empty_recipe THEN RAISE EXCEPTION 'Rejected replenishment changed the recipe'; END IF;
  PERFORM public.edit_inventory_item(hid, gen_random_uuid(), jsonb_build_object(
    'kind', 'meal', 'id', 'empty-test',
    'expected', jsonb_build_object('portions', 0, 'small', 0, 'box', 'freezer-box:b'),
    'changes', jsonb_build_object('box', '')));
  PERFORM public.adjust_inventory_quantity(hid, refill_op, 'empty-test', 'M', 1);
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id = hid AND id = 'empty-test';
  IF actual->'portions' IS DISTINCT FROM '1'::jsonb OR actual->>'box' IS DISTINCT FROM '' THEN RAISE EXCEPTION 'Retry after clearing stale assignment failed'; END IF;
  RAISE NOTICE 'PASS: stale empty recipe rejected, then retried safely';

  BEGIN
    UPDATE public.household_items SET data = jsonb_set(data, '{box}', '"freezer-box:other"') WHERE household_id = hid AND id = 'meal-test';
    RAISE EXCEPTION 'Cross-household compartment accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.household_items WHERE household_id = other_hid) THEN RAISE EXCEPTION 'Cross-household read exposed'; END IF;
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id = hid AND id = 'legacy-test';
  IF actual->>'box' IS DISTINCT FROM 'Box 7' OR actual->'portions' IS DISTINCT FROM '2'::jsonb THEN RAISE EXCEPTION 'Legacy meal changed'; END IF;
  RAISE NOTICE 'PASS: household isolation and legacy location preserved';
END;
$$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: FREEZER-01 database integrity (fixtures rolled back)' AS result;
