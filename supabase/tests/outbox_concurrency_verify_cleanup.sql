-- DB-02 (#7): dedicated test project only.
-- Execute after both concurrent sessions have completed.

BEGIN;

DO $$
DECLARE
  hid constant uuid :=
    'db020000-0000-4000-8000-000000000001';

  op constant uuid :=
    'db020000-0000-4000-8000-000000000002';

  actual jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.households
    WHERE id = hid
      AND name = 'DB02 fictional concurrency fixture'
  ) THEN
    RAISE EXCEPTION 'Expected fictional fixture not found';
  END IF;

  SELECT data INTO STRICT actual
  FROM public.household_items
  WHERE household_id = hid
    AND id = 'category-a';

  IF actual IS DISTINCT FROM
    '{"id":"category-a","name":"Fictional updated"}'::jsonb
  THEN
    RAISE EXCEPTION 'Unexpected final record state';
  END IF;

  IF (
    SELECT count(*)
    FROM public.inventory_operations
    WHERE household_id = hid
  ) <> 1 THEN
    RAISE EXCEPTION 'Unexpected operation ledger count';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.inventory_operations
    WHERE household_id = hid
      AND operation_id = op
      AND result IS NOT NULL
      AND result->'replayed' = 'false'::jsonb
  ) THEN
    RAISE EXCEPTION 'Original receipt missing';
  END IF;

  RAISE NOTICE 'PASS: Final record state';
  RAISE NOTICE 'PASS: Exactly one committed operation';
  RAISE NOTICE 'PASS: Original receipt retained';

  -- Remove only the explicitly identified fictional fixture.
  DELETE FROM public.households
  WHERE id = hid
    AND name = 'DB02 fictional concurrency fixture';

  IF EXISTS (
    SELECT 1 FROM public.household_items
    WHERE household_id = hid
  ) OR EXISTS (
    SELECT 1 FROM public.inventory_operations
    WHERE household_id = hid
  ) OR EXISTS (
    SELECT 1 FROM public.household_members
    WHERE household_id = hid
  ) THEN
    RAISE EXCEPTION 'Fixture cleanup incomplete';
  END IF;
END;
$$;

COMMIT;

SELECT 'PASS: DB-02 concurrency verification and cleanup'
  AS result;
