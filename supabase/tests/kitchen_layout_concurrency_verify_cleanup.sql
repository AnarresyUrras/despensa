-- UX-05B (#96): dedicated test project only. Run after A and B both pass.
BEGIN;
DO $$
DECLARE
  hid constant uuid := '960b0000-0000-4000-8000-000000000001';
  actual jsonb;
  expected jsonb := '{"id":"kitchen-layout:household","walls":[{"id":"wall:race","name":"Wall A","width":10,"height":10,"furniture":[{"id":"item:race","name":"Cabinet A","type":"upper-cabinet","color":"#E3EDDF","x":0,"y":0,"width":4,"height":4,"locationId":"cat:kitchen-race"}]}]}';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.households WHERE id=hid AND name='UX-05B fictional concurrency fixture') THEN
    RAISE EXCEPTION 'Expected fictional fixture not found';
  END IF;
  SELECT data INTO STRICT actual FROM public.household_items
    WHERE household_id=hid AND id='kitchen-layout:household' AND kind='kitchen_layout';
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Winning layout changed'; END IF;
  SELECT data INTO STRICT actual FROM public.household_items
    WHERE household_id=hid AND id='stock:kitchen-race' AND kind='stock';
  IF actual IS DISTINCT FROM '{"id":"stock:kitchen-race","name":"Fictional rice","location":"Fictional pantry","closed":3,"opened":1,"unit":"Packungen"}'::jsonb THEN
    RAISE EXCEPTION 'Inventory changed during layout save';
  END IF;
  SELECT data INTO STRICT actual FROM public.household_items
    WHERE household_id=hid AND id='cat:kitchen-race' AND kind='cat';
  IF actual IS DISTINCT FROM '{"id":"cat:kitchen-race","name":"Fictional pantry"}'::jsonb THEN
    RAISE EXCEPTION 'Category changed during layout save';
  END IF;
  IF (SELECT count(*) FROM public.household_items WHERE household_id=hid) <> 3 THEN
    RAISE EXCEPTION 'Unexpected household records';
  END IF;
  IF (SELECT count(*) FROM public.inventory_operations WHERE household_id=hid) <> 1
    OR NOT EXISTS (SELECT 1 FROM public.inventory_operations WHERE household_id=hid
      AND operation_id='960b0000-0000-4000-8000-000000000002' AND result IS NOT NULL) THEN
    RAISE EXCEPTION 'Unexpected committed operation ledger';
  END IF;
  DELETE FROM public.households WHERE id=hid AND name='UX-05B fictional concurrency fixture';
  IF EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid)
    OR EXISTS (SELECT 1 FROM public.inventory_operations WHERE household_id=hid)
    OR EXISTS (SELECT 1 FROM public.household_members WHERE household_id=hid) THEN
    RAISE EXCEPTION 'Fixture cleanup incomplete';
  END IF;
END;
$$;
COMMIT;
SELECT 'PASS: UX-05B concurrency verified and fixture removed' AS result;
