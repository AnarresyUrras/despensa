-- FREEZER-01 (#71): dedicated test project only. Run after A and B both pass.
BEGIN;
DO $$
DECLARE
  hid constant uuid := 'f7100000-0000-4000-8000-000000000001';
  actual jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.households WHERE id = hid
    AND name = 'FREEZER-01 fictional concurrency fixture') THEN
    RAISE EXCEPTION 'Expected fictional fixture not found';
  END IF;
  SELECT data INTO STRICT actual FROM public.household_items
  WHERE household_id = hid AND id = 'freezer71-race-meal' AND kind = 'meal';
  IF actual IS DISTINCT FROM '{"id":"freezer71-race-meal","name":"Fictional soup","date":"2026-01-01","portions":1,"small":0,"location":"Fictional freezer","box":"freezer-box:race","ingredients":[],"recipeText":"Fictional recipe"}'::jsonb THEN
    RAISE EXCEPTION 'Unexpected meal state';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.household_items
    WHERE household_id = hid AND id = 'freezer-layout:race' AND kind = 'freezer_layout'
      AND data#>>'{compartments,0,id}' = 'freezer-box:race') THEN
    RAISE EXCEPTION 'Occupied box is missing';
  END IF;
  IF (SELECT count(*) FROM public.inventory_operations WHERE household_id = hid) <> 1
    OR NOT EXISTS (SELECT 1 FROM public.inventory_operations WHERE household_id = hid
      AND operation_id = 'f7100000-0000-4000-8000-000000000002' AND result IS NOT NULL) THEN
    RAISE EXCEPTION 'Unexpected committed operation ledger';
  END IF;
  IF (SELECT count(*) FROM public.household_items WHERE household_id = hid AND kind = 'log') <> 1 THEN
    RAISE EXCEPTION 'Unexpected movement count';
  END IF;
  DELETE FROM public.households WHERE id = hid AND name = 'FREEZER-01 fictional concurrency fixture';
  IF EXISTS (SELECT 1 FROM public.household_items WHERE household_id = hid)
    OR EXISTS (SELECT 1 FROM public.inventory_operations WHERE household_id = hid)
    OR EXISTS (SELECT 1 FROM public.household_members WHERE household_id = hid) THEN
    RAISE EXCEPTION 'Fixture cleanup incomplete';
  END IF;
END;
$$;
COMMIT;
SELECT 'PASS: FREEZER-01 concurrency state verified and fixture removed' AS result;
