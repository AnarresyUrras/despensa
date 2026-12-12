-- FREEZER-01 (#71): dedicated test project ONLY. Never run in production.
-- Execute only after both A/B pairs have passed.
BEGIN;
DO $$
DECLARE
  hid constant uuid:='f7100000-0000-4000-8000-000000000101';
  actual jsonb;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.households WHERE id=hid AND name='FREEZER-01 fictional portion concurrency fixture') THEN
    RAISE EXCEPTION 'Expected fictional fixture not found';
  END IF;
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='race-meal-1' AND kind='meal';
  IF actual IS DISTINCT FROM '{"id":"race-meal-1","name":"Fictional stew","date":"2026-01-01","portions":10,"small":2,"location":"Large freezer","box":"freezer-box:race-large","recipeText":"Fictional recipe","ingredients":[],"photoPath":"fictional.jpg","pdfPath":"fictional.pdf","portionLocations":[{"location":"Large freezer","box":"freezer-box:race-large","medium":6,"small":1},{"location":"Small freezer","box":"freezer-box:race-small","medium":2,"small":1}]}'::jsonb THEN
    RAISE EXCEPTION 'Race 1 inventory or recipe changed unexpectedly';
  END IF;
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='race-meal-2' AND kind='meal';
  IF actual IS DISTINCT FROM '{"id":"race-meal-2","name":"Fictional stew","date":"2026-01-01","portions":9,"small":2,"location":"Large freezer","box":"freezer-box:race-large","recipeText":"Fictional recipe","ingredients":[],"photoPath":"fictional.jpg","pdfPath":"fictional.pdf","portionLocations":[{"location":"Large freezer","box":"freezer-box:race-large","medium":6,"small":1},{"location":"Small freezer","box":"freezer-box:race-small","medium":1,"small":1}]}'::jsonb THEN
    RAISE EXCEPTION 'Race 2 inventory or recipe changed unexpectedly';
  END IF;
  IF (SELECT count(*) FROM public.inventory_operations WHERE household_id=hid)<>3
    OR (SELECT count(*) FROM public.inventory_operations WHERE household_id=hid AND result IS NOT NULL AND operation_id IN ('f7100000-0000-4000-8000-000000000102','f7100000-0000-4000-8000-000000000104','f7100000-0000-4000-8000-000000000105'))<>3 THEN
    RAISE EXCEPTION 'Unexpected operation ledger';
  END IF;
  IF (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log')<>1
    OR NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND kind='log'
      AND id='op:f7100000-0000-4000-8000-000000000105' AND data->'qty'='1'::jsonb AND data->>'type'='out' AND data->>'location'='Small freezer') THEN
    RAISE EXCEPTION 'Unexpected consumption history';
  END IF;
  DELETE FROM public.households WHERE id=hid AND name='FREEZER-01 fictional portion concurrency fixture';
  IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid)
    OR EXISTS(SELECT 1 FROM public.inventory_operations WHERE household_id=hid)
    OR EXISTS(SELECT 1 FROM public.household_members WHERE household_id=hid) THEN
    RAISE EXCEPTION 'Fixture cleanup incomplete';
  END IF;
END;
$$;
COMMIT;
SELECT 'PASS: Both portion races verified and fixture removed' AS result;
