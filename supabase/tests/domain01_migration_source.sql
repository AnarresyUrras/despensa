-- DOMAIN-01 (#70): run only against a disposable test database as administrator.
-- Requires existing migrations, the ledger and at least one fictional Auth user.
-- RED before installing the source helper; GREEN after installing it.
-- Fictional fixtures are rolled back. No production use.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;

DO $test$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
  first_snapshot jsonb;
  next_snapshot jsonb;
  before_rows jsonb;
  after_rows jsonb;
  api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF has_function_privilege(api_role, 'public._read_domain_migration_source(uuid)', 'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected source helper permission %', api_role;
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS 01: private helper permissions';

  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households (id, name, join_code, created_by) VALUES
    (hid, 'DOMAIN-01 fictional source A', upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), actor),
    (other_hid, 'DOMAIN-01 fictional source B', upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), actor);
  INSERT INTO public.household_members (household_id, user_id, role) VALUES
    (hid, actor, 'owner'), (other_hid, actor, 'owner');
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);

  INSERT INTO public.household_data (household_id, data) VALUES
    (hid, '{"migrated":true,"stock":[{"id":"archived-only","closed":99}]}'),
    (other_hid, '{}');

  -- An empty row source must not silently resurrect an archive.
  BEGIN
    PERFORM public._read_domain_migration_source(other_hid);
    RAISE EXCEPTION 'Uninitialized household accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;
  RAISE NOTICE 'PASS 02: empty row source blocked';

  INSERT INTO public.household_items (household_id, id, kind, data) VALUES
    (hid, 'rice', 'stock', '{"id":"rice","name":"Fictional rice","closed":3,"opened":1,"unit":"Packungen","min":0,"location":"Shelf A","expiry":"2027-01-01"}'),
    (hid, 'soup', 'meal', '{"id":"soup","name":"Fictional soup","portions":4,"small":1,"date":"2026-01-01","location":"Freezer A","photoPath":"fictional/photo.png","pdfPath":"fictional/recipe.pdf","ingredients":[]}'),
    (hid, 'cat-a', 'cat', '{"id":"cat-a","name":"Shelf A"}'),
    (other_hid, 'rice', 'stock', '{"id":"rice","name":"Other fictional rice","closed":9,"opened":0,"unit":"Packungen","min":0,"location":"Shelf B"}');

  SELECT jsonb_agg(to_jsonb(i) ORDER BY i.household_id, i.id) INTO before_rows
  FROM public.household_items i WHERE i.household_id IN (hid, other_hid);
  first_snapshot := public._read_domain_migration_source(hid);
  IF first_snapshot->>'householdId' IS DISTINCT FROM hid::text
     OR first_snapshot->'sourceVersion' IS DISTINCT FROM '1'::jsonb
     OR jsonb_array_length(first_snapshot->'source'->'stock') <> 1
     OR first_snapshot->'source'->'stock'->0->'closed' IS DISTINCT FROM '3'::jsonb
     OR first_snapshot->'source'->'freezerMeals'->0->>'photoPath' IS DISTINCT FROM 'fictional/photo.png'
     OR first_snapshot->'source'->'freezerMeals'->0->>'pdfPath' IS DISTINCT FROM 'fictional/recipe.pdf'
     OR first_snapshot->'source'->'plan' IS DISTINCT FROM '[]'::jsonb
     OR first_snapshot->'source'->'categories'->0->>'id' IS DISTINCT FROM 'cat-a'
     OR first_snapshot->'archive'->'data'->'stock'->0->>'id' IS DISTINCT FROM 'archived-only'
     OR jsonb_array_length(first_snapshot->'rows') <> 3 THEN
    RAISE EXCEPTION 'Source snapshot differs from authoritative rows';
  END IF;
  RAISE NOTICE 'PASS 03: authoritative rows, archive separation, attachments and household isolation';

  IF first_snapshot IS DISTINCT FROM public._read_domain_migration_source(hid) THEN
    RAISE EXCEPTION 'Unchanged snapshot is not deterministic';
  END IF;
  SELECT jsonb_agg(to_jsonb(i) ORDER BY i.household_id, i.id) INTO after_rows
  FROM public.household_items i WHERE i.household_id IN (hid, other_hid);
  IF before_rows IS DISTINCT FROM after_rows OR EXISTS (
    SELECT 1 FROM public.household_domain_migrations WHERE household_id IN (hid, other_hid)
  ) THEN
    RAISE EXCEPTION 'Read-only helper modified inventory or ledger';
  END IF;
  RAISE NOTICE 'PASS 04: deterministic and read-only';

  UPDATE public.household_items SET data = jsonb_set(data, '{closed}', '2'::jsonb)
  WHERE household_id = hid AND id = 'rice';
  next_snapshot := public._read_domain_migration_source(hid);
  IF next_snapshot IS NOT DISTINCT FROM first_snapshot
    OR next_snapshot->'source'->'stock'->0->'closed' IS DISTINCT FROM '2'::jsonb THEN
    RAISE EXCEPTION 'Changed source not reflected in snapshot';
  END IF;
  RAISE NOTICE 'PASS 05: source changes visible to a subsequent read';

  UPDATE public.household_data SET data = '{"stock":[{"id":"unconfirmed"}]}' WHERE household_id = hid;
  BEGIN
    PERFORM public._read_domain_migration_source(hid);
    RAISE EXCEPTION 'Unconfirmed archive accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;
  UPDATE public.household_data SET data = '{"migrated":true}' WHERE household_id = hid;
  RAISE NOTICE 'PASS 06: unconfirmed archive blocked';

  -- Use a category row so inventory-specific triggers do not alter the fixture.
  INSERT INTO public.household_items (household_id, id, kind, data)
    VALUES (hid, '123', 'cat', '{"id":123,"name":"Fictional numeric ID"}');
  next_snapshot := public._read_domain_migration_source(hid);
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(next_snapshot->'source'->'categories') AS c(value)
    WHERE value->'id' = '123'::jsonb) THEN
    RAISE EXCEPTION 'Valid legacy numeric identifier not preserved';
  END IF;
  UPDATE public.household_items SET data = '{"id":"different","name":"Fictional mismatch"}'
    WHERE household_id = hid AND id = '123';
  BEGIN
    PERFORM public._read_domain_migration_source(hid);
    RAISE EXCEPTION 'Mismatched identifier accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;
  DELETE FROM public.household_items WHERE household_id = hid AND id = '123';
  INSERT INTO public.household_items (household_id, id, kind, data)
    VALUES (hid, '9007199254740992', 'cat', '{"id":9007199254740992,"name":"Unsafe numeric ID"}');
  BEGIN
    PERFORM public._read_domain_migration_source(hid);
    RAISE EXCEPTION 'Unsafe numeric identifier accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;
  DELETE FROM public.household_items WHERE household_id = hid AND id = '9007199254740992';
  RAISE NOTICE 'PASS 07: valid legacy numeric ID preserved, mismatched ID rejected';

  INSERT INTO public.household_domain_migrations (household_id, source_version, target_version, source_snapshot, mappings)
    VALUES (hid, 1, 2, first_snapshot, '[]');
  BEGIN
    PERFORM public._read_domain_migration_source(hid);
    RAISE EXCEPTION 'Already migrated household accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;
  BEGIN
    PERFORM public._read_domain_migration_source(NULL);
    RAISE EXCEPTION 'Null household accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;
  RAISE NOTICE 'PASS 08: migrated and unknown households blocked';
END;
$test$;

ROLLBACK;
