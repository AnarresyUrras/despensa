-- DOMAIN-01 (#70): run with psql as database administrator ONLY against a
-- dedicated disposable Supabase test database containing fictional Auth users.
-- Install the ledger migration before GREEN. All fixtures are rolled back.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;

DO $test$
DECLARE
  actor uuid;
  first_household uuid := gen_random_uuid();
  second_household uuid := gen_random_uuid();
  unknown_household uuid := gen_random_uuid();
  snapshot jsonb := '{"stock":[{"id":"fictional-rice","closed":2}]}'::jsonb;
  ledger_mappings jsonb := '[{"legacyId":"fictional-rice","entityId":"fictional-rice"}]'::jsonb;
  api_role text;
  privilege_name text;
  target regclass := 'public.household_domain_migrations'::regclass;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = target AND relrowsecurity) THEN
    RAISE EXCEPTION 'Ledger RLS missing';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
    AND tablename = 'household_domain_migrations') THEN
    RAISE EXCEPTION 'Unexpected ledger API policy';
  END IF;
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    FOREACH privilege_name IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] LOOP
      IF has_table_privilege(api_role, target, privilege_name) THEN
        RAISE EXCEPTION 'Unexpected ledger privilege % / %', api_role, privilege_name;
      END IF;
      IF privilege_name IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES') AND
         has_any_column_privilege(api_role, target, privilege_name) THEN
        RAISE EXCEPTION 'Unexpected ledger column privilege % / %', api_role, privilege_name;
      END IF;
    END LOOP;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime'
    AND schemaname = 'public' AND tablename = 'household_domain_migrations') THEN
    RAISE EXCEPTION 'Private ledger is published';
  END IF;
  RAISE NOTICE 'PASS 01: ledger privileges, RLS and Realtime isolation';

  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households (id, name, join_code, created_by) VALUES
    (first_household, 'DOMAIN-01 fictional household A', upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), actor),
    (second_household, 'DOMAIN-01 fictional household B', upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), actor);
  INSERT INTO public.household_members (household_id, user_id, role) VALUES
    (first_household, actor, 'owner'), (second_household, actor, 'owner');
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);

  -- A new household has no version-2 receipt. Legacy writes still work.
  IF EXISTS (SELECT 1 FROM public.household_domain_migrations WHERE household_id IN (first_household, second_household)) THEN
    RAISE EXCEPTION 'Unexpected migration receipt';
  END IF;
  INSERT INTO public.household_items (household_id, id, kind, data)
  VALUES (first_household, 'fictional-rice', 'stock',
    '{"id":"fictional-rice","name":"Fictional rice","closed":2,"opened":0,"unit":"Packungen","min":0,"location":"Schrank 1"}');
  RAISE NOTICE 'PASS 02: default legacy state and existing stock write';

  -- The kind allowlist must not be widened prematurely.
  BEGIN
    INSERT INTO public.household_items (household_id, id, kind, data)
    VALUES (first_household, 'fictional-product', 'product', '{"id":"fictional-product","name":"Fictional product"}');
    RAISE EXCEPTION 'New domain kind accepted before cutover support';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
  RAISE NOTICE 'PASS 03: new kinds remain disabled';

  -- Test the future receipt format as administrator; this is not cutover.
  INSERT INTO public.household_domain_migrations (household_id, source_version, target_version, source_snapshot, mappings)
  VALUES (first_household, 1, 2, snapshot, ledger_mappings),
         (second_household, 1, 2, snapshot, ledger_mappings);
  IF (SELECT count(*) FROM public.household_domain_migrations
      WHERE household_id IN (first_household, second_household)
        AND source_snapshot = snapshot AND mappings = ledger_mappings) <> 2 THEN
    RAISE EXCEPTION 'Receipt scope or payload mismatch';
  END IF;
  RAISE NOTICE 'PASS 04: household-scoped receipts preserve snapshots';

  BEGIN
    INSERT INTO public.household_domain_migrations (household_id, source_version, target_version, source_snapshot, mappings)
    VALUES (first_household, 1, 2, snapshot, ledger_mappings);
    RAISE EXCEPTION 'Duplicate receipt accepted';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;
  RAISE NOTICE 'PASS 05: duplicate receipt rejected';

  DELETE FROM public.household_domain_migrations WHERE household_id = second_household;
  BEGIN
    INSERT INTO public.household_domain_migrations (household_id, source_version, target_version, source_snapshot, mappings)
    VALUES (second_household, 2, 2, snapshot, ledger_mappings);
    RAISE EXCEPTION 'Invalid migration version accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
  BEGIN
    INSERT INTO public.household_domain_migrations (household_id, source_version, target_version, source_snapshot, mappings)
    VALUES (second_household, 1, 2, '[]'::jsonb, ledger_mappings);
    RAISE EXCEPTION 'Invalid source snapshot accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
  BEGIN
    INSERT INTO public.household_domain_migrations (household_id, source_version, target_version, source_snapshot, mappings)
    VALUES (second_household, 1, 2, snapshot, '{}'::jsonb);
    RAISE EXCEPTION 'Invalid mappings accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
  RAISE NOTICE 'PASS 06: invalid versions and JSON shapes rejected';

  BEGIN
    INSERT INTO public.household_domain_migrations (household_id, source_version, target_version, source_snapshot, mappings)
    VALUES (unknown_household, 1, 2, snapshot, ledger_mappings);
    RAISE EXCEPTION 'Orphan receipt accepted';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;
  RAISE NOTICE 'PASS 07: orphan receipt rejected';

  -- Writing a receipt alone must not rewrite authoritative inventory.
  IF NOT EXISTS (SELECT 1 FROM public.household_items WHERE household_id = first_household
    AND id = 'fictional-rice' AND kind = 'stock' AND data->'closed' = '2'::jsonb) THEN
    RAISE EXCEPTION 'Legacy stock changed';
  END IF;
  RAISE NOTICE 'PASS 08: receipt does not change legacy stock';
END;
$test$;

ROLLBACK;
