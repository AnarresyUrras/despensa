-- DB-02 (#7): dedicated test project only.
BEGIN;

DO $$
DECLARE
  actor uuid;
  hid constant uuid :=
    'db020000-0000-4000-8000-000000000001';
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.households WHERE id = hid
  ) THEN
    RAISE EXCEPTION 'Concurrency fixture already exists';
  END IF;

  SELECT id INTO STRICT actor
  FROM auth.users
  ORDER BY id
  LIMIT 1;

  INSERT INTO public.households(
    id, name, join_code, created_by
  )
  VALUES (
    hid,
    'DB02 fictional concurrency fixture',
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
    actor
  );

  INSERT INTO public.household_members(
    household_id, user_id, role
  )
  VALUES (hid, actor, 'owner');

  INSERT INTO public.household_items(
    household_id, id, kind, data
  )
  VALUES (
    hid,
    'category-a',
    'cat',
    '{"id":"category-a","name":"Fictional original"}'
  );
END;
$$;

COMMIT;

SELECT 'PASS: Concurrency fixture created' AS result;
