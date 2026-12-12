-- DOMAIN-01 (#70): disposable TEST database only, as database administrator.
-- Requires the version fence migration and a fictional Auth user.
-- All fixtures and simulated version changes roll back.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;

DO $test$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
  api_role text;
  privilege_name text;
  statement text;
  target regclass := 'public.household_domain_versions'::regclass;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = target AND relrowsecurity)
    OR EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'household_domain_versions') THEN
    RAISE EXCEPTION 'Unexpected version RLS configuration';
  END IF;
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    FOREACH privilege_name IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] LOOP
      IF has_table_privilege(api_role, target, privilege_name) THEN
        RAISE EXCEPTION 'Unexpected version table privilege';
      END IF;
      IF privilege_name IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES') AND
        has_any_column_privilege(api_role, target, privilege_name) THEN
        RAISE EXCEPTION 'Unexpected version column privilege';
      END IF;
    END LOOP;
    IF has_function_privilege(api_role, 'public._initialize_household_domain_version()', 'EXECUTE')
      OR has_function_privilege(api_role, 'public._guard_household_domain_write()', 'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected helper permission';
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS 01: private marker and helper permissions';

  IF EXISTS (SELECT 1 FROM public.households h LEFT JOIN public.household_domain_versions v
    ON v.household_id = h.id WHERE v.household_id IS NULL) THEN
    RAISE EXCEPTION 'Existing household missing version marker';
  END IF;
  RAISE NOTICE 'PASS 02: existing household initialization';

  SELECT id INTO STRICT actor FROM auth.users LIMIT 1;
  INSERT INTO public.households (id, name, join_code, created_by) VALUES
    (hid, 'DOMAIN01 fictional fence A', upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), actor),
    (other_hid, 'DOMAIN01 fictional fence B', upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), actor);
  INSERT INTO public.household_members (household_id, user_id, role) VALUES
    (hid, actor, 'owner'), (other_hid, actor, 'owner');
  IF (SELECT count(*) FROM public.household_domain_versions
    WHERE household_id IN (hid, other_hid) AND domain_version = 1) <> 2 THEN
    RAISE EXCEPTION 'New households missing initial versions';
  END IF;
  RAISE NOTICE 'PASS 03: new households default to v1';

  INSERT INTO public.household_items (household_id, id, kind, data) VALUES
    (hid, 'fence-cat', 'cat', '{"id":"fence-cat","name":"Fictional shelf"}');
  UPDATE public.household_items SET data = data || '{"name":"Edited shelf"}'::jsonb
    WHERE household_id = hid AND id = 'fence-cat';
  INSERT INTO public.household_data (household_id, data) VALUES (hid, '{}');
  UPDATE public.household_data SET data = '{"migrated":true}' WHERE household_id = hid;
  DELETE FROM public.household_items WHERE household_id = hid AND id = 'fence-cat';
  DELETE FROM public.household_data WHERE household_id = hid;
  INSERT INTO public.household_items (household_id, id, kind, data) VALUES
    (hid, 'fence-cat', 'cat', '{"id":"fence-cat","name":"Original shelf"}');
  INSERT INTO public.household_data (household_id, data) VALUES (hid, '{"migrated":true}');
  RAISE NOTICE 'PASS 04: v1 writes remain compatible';

  BEGIN
    UPDATE public.household_items SET household_id = other_hid
      WHERE household_id = hid AND id = 'fence-cat';
    RAISE EXCEPTION 'Cross-household reassignment accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  RAISE NOTICE 'PASS 05: cross-household reassignment rejected';

  -- Simulate only the version marker, not a real migration.
  UPDATE public.household_domain_versions SET domain_version = 2 WHERE household_id = hid;
  -- Execute as database administrator: the trigger must also stop old RPCs
  -- whose SECURITY DEFINER owner would normally bypass row policies.
  FOREACH statement IN ARRAY ARRAY[
    format('INSERT INTO public.household_items (household_id,id,kind,data) VALUES (%L,''new-cat'',''cat'',''{"id":"new-cat"}'')', hid),
    format('UPDATE public.household_items SET data = data || ''{"name":"wrong"}''::jsonb WHERE household_id = %L AND id = ''fence-cat''', hid),
    format('DELETE FROM public.household_items WHERE household_id = %L AND id = ''fence-cat''', hid),
    format('INSERT INTO public.household_data (household_id,data) VALUES (%L,''{}'') ON CONFLICT (household_id) DO NOTHING', hid),
    format('UPDATE public.household_data SET data = ''{}'' WHERE household_id = %L', hid),
    format('DELETE FROM public.household_data WHERE household_id = %L', hid)
  ] LOOP
    BEGIN
      EXECUTE statement;
      RAISE EXCEPTION 'Legacy write accepted on v2';
    EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
    END;
  END LOOP;
  IF (SELECT data FROM public.household_items WHERE household_id = hid AND id = 'fence-cat')
       IS DISTINCT FROM '{"id":"fence-cat","name":"Original shelf"}'::jsonb
    OR (SELECT data FROM public.household_data WHERE household_id = hid)
       IS DISTINCT FROM '{"migrated":true}'::jsonb THEN
    RAISE EXCEPTION 'Rejected write changed source data';
  END IF;
  RAISE NOTICE 'PASS 06: v2 rejects legacy writes even as owner';

  INSERT INTO public.household_items (household_id, id, kind, data) VALUES
    (other_hid, 'fence-cat', 'cat', '{"id":"fence-cat"}');
  INSERT INTO public.household_data (household_id, data) VALUES (other_hid, '{}');
  RAISE NOTICE 'PASS 07: other v1 household remains writable';

  DELETE FROM public.household_domain_versions WHERE household_id = other_hid;
  BEGIN
    UPDATE public.household_data SET data = '{"migrated":true}' WHERE household_id = other_hid;
    RAISE EXCEPTION 'Missing marker accepted';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  RAISE NOTICE 'PASS 08: missing marker fails closed';

  DELETE FROM public.households WHERE id = hid;
  IF EXISTS (SELECT 1 FROM public.household_domain_versions WHERE household_id = hid)
    OR EXISTS (SELECT 1 FROM public.household_items WHERE household_id = hid)
    OR EXISTS (SELECT 1 FROM public.household_data WHERE household_id = hid) THEN
    RAISE EXCEPTION 'Household cascade did not clean up';
  END IF;
  RAISE NOTICE 'PASS 09: parent household cascade remains supported';
END;
$test$;

ROLLBACK;
