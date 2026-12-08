-- SEC-04: Restrict privileges on application-owned objects only.
-- Prerequisites: DB-01 schema and configured private household-files bucket.
-- Review and validate in a separate test project before applying to production.
-- This migration does not change application records, policies, or Storage files.

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;

REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE
  public.households, public.household_members,
  public.household_data, public.household_items
  FROM PUBLIC, anon, authenticated, service_role;

-- The legacy JSON table is read/upsert-only in the application.
REVOKE DELETE ON TABLE public.household_data
  FROM PUBLIC, anon, authenticated, service_role;

-- Keep existing authorized table grants and RLS policies unchanged.
REVOKE EXECUTE ON FUNCTION
  public.create_household(text), public.join_household(text),
  public.is_household_member(uuid), public.touch_household_items()
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.create_household(text),
  public.join_household(text), public.is_household_member(uuid)
  TO authenticated;

-- Existing function bodies already qualify application and auth objects.
ALTER FUNCTION public.create_household(text) SET search_path TO pg_catalog, pg_temp;
ALTER FUNCTION public.join_household(text) SET search_path TO pg_catalog, pg_temp;
ALTER FUNCTION public.is_household_member(uuid) SET search_path TO pg_catalog, pg_temp;
ALTER FUNCTION public.touch_household_items() SET search_path TO pg_catalog, pg_temp;

-- Verify the expected configuration before committing. A failure rolls back the migration.
DO $security_checks$
DECLARE
  api_role text;
  table_name text;
  privilege_name text;
  function_signature text;
  expected boolean;
  actual boolean;
  target regclass;
  fn regprocedure;
BEGIN
  -- Check effective privileges, including grants inherited through other roles.
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    FOREACH table_name IN ARRAY ARRAY['households', 'household_members', 'household_data', 'household_items'] LOOP
      target := to_regclass('public.' || table_name);
      IF target IS NULL OR NOT EXISTS (
        SELECT 1 FROM pg_class WHERE oid = target AND relrowsecurity
      ) THEN
        RAISE EXCEPTION 'Missing table or disabled RLS: %', table_name;
      END IF;

      FOREACH privilege_name IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] LOOP
        expected := api_role = 'authenticated' AND (
          privilege_name = 'SELECT'
          OR (table_name IN ('household_data', 'household_items') AND privilege_name IN ('INSERT', 'UPDATE'))
          OR (table_name = 'household_items' AND privilege_name = 'DELETE')
        );
        actual := has_table_privilege(api_role, target, privilege_name);
        IF actual IS DISTINCT FROM expected THEN
          RAISE EXCEPTION 'Unexpected table privilege: % / % / %', api_role, table_name, privilege_name;
        END IF;
        IF NOT expected AND privilege_name IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES') THEN
          IF has_any_column_privilege(api_role, target, privilege_name) THEN
            RAISE EXCEPTION 'Unexpected column privilege: % / % / %', api_role, table_name, privilege_name;
          END IF;
        END IF;
      END LOOP;
    END LOOP;

    FOREACH function_signature IN ARRAY ARRAY[
      'public.create_household(text)', 'public.join_household(text)',
      'public.is_household_member(uuid)', 'public.touch_household_items()'
    ] LOOP
      fn := to_regprocedure(function_signature);
      IF fn IS NULL THEN
        RAISE EXCEPTION 'Missing function: %', function_signature;
      END IF;
      expected := api_role = 'authenticated' AND function_signature <> 'public.touch_household_items()';
      IF has_function_privilege(api_role, fn::oid, 'EXECUTE') IS DISTINCT FROM expected THEN
        RAISE EXCEPTION 'Unexpected function permission: % / %', api_role, function_signature;
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM pg_proc WHERE oid = fn::oid
          AND prosecdef = (function_signature <> 'public.touch_household_items()')
          AND proconfig @> ARRAY['search_path=pg_catalog, pg_temp']::text[]
      ) THEN
        RAISE EXCEPTION 'Unexpected function configuration: %', function_signature;
      END IF;
    END LOOP;

    IF has_sequence_privilege(api_role, 'public.household_items_seq_seq', 'USAGE')
       OR has_sequence_privilege(api_role, 'public.household_items_seq_seq', 'SELECT')
       OR has_sequence_privilege(api_role, 'public.household_items_seq_seq', 'UPDATE') THEN
      RAISE EXCEPTION 'Unexpected direct sequence permission: %', api_role;
    END IF;
    IF has_schema_privilege(api_role, 'public', 'CREATE') THEN
      RAISE EXCEPTION 'Unexpected schema creation permission: %', api_role;
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('anon', 'authenticated') AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'A client role can bypass RLS';
  END IF;

  -- Check the existing policy inventory without changing policies or reading household rows.
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename IN
      ('households', 'household_members', 'household_data', 'household_items')) <> 6 THEN
    RAISE EXCEPTION 'Unexpected application policy count; review policies manually';
  END IF;
  IF EXISTS (
    SELECT 1 FROM (VALUES
      ('households', 'members can view own households', 'SELECT'),
      ('household_members', 'members can view membership', 'SELECT'),
      ('household_data', 'members can read household data', 'SELECT'),
      ('household_data', 'members can insert household data', 'INSERT'),
      ('household_data', 'members can update household data', 'UPDATE'),
      ('household_items', 'members manage items', 'ALL')
    ) AS e(tbl, policy, cmd)
    WHERE NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public'
      AND p.tablename = e.tbl AND p.policyname = e.policy AND p.cmd = e.cmd
      AND p.roles = ARRAY['authenticated']::name[])
  ) THEN
    RAISE EXCEPTION 'Expected application policy missing or changed';
  END IF;

  IF (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'storage' AND c.relname IN ('objects','buckets') AND c.relrowsecurity) <> 2 THEN
    RAISE EXCEPTION 'Storage RLS missing or disabled';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM storage.buckets WHERE id = 'household-files' AND public IS FALSE
      AND file_size_limit = 5242880
      AND allowed_mime_types @> ARRAY['image/jpeg','image/png','image/webp','application/pdf']::text[]
      AND allowed_mime_types <@ ARRAY['image/jpeg','image/png','image/webp','application/pdf']::text[]
  ) THEN
    RAISE EXCEPTION 'Unexpected recipe attachment bucket configuration';
  END IF;
  IF EXISTS (
    SELECT 1 FROM (VALUES
      ('Household members can view files', 'SELECT'),
      ('Household members can upload files', 'INSERT'),
      ('Household members can update files', 'UPDATE'),
      ('Household members can delete files', 'DELETE')
    ) AS e(policy, cmd)
    WHERE NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'storage'
      AND p.tablename = 'objects' AND p.policyname = e.policy AND p.cmd = e.cmd
      AND p.roles = ARRAY['authenticated']::name[])
  ) THEN
    RAISE EXCEPTION 'Expected Storage policy missing or changed';
  END IF;
  IF (SELECT count(*) FROM pg_publication_tables WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public' AND tablename IN ('household_items', 'household_data')) <> 2 THEN
    RAISE EXCEPTION 'Missing expected Realtime publication entry';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.household_items'::regclass AND relreplident = 'f') THEN
    RAISE EXCEPTION 'Unexpected inventory replica identity';
  END IF;
END;
$security_checks$;

COMMIT;
