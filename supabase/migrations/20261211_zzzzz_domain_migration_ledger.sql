-- DOMAIN-01 (#70): prepare the protected migration ledger only.
-- Requires the DB-01 baseline and SEC-04 permission hardening.
-- No household is converted, no existing rows are rewritten, and no new
-- household_items kinds are enabled by this migration.

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;

-- A missing completed migration means domain version 1. A future cutover
-- transaction must insert the version-2 receipt only after validating and
-- replacing authoritative rows and installing the old-client write fence.
-- This table is not an API and does not itself implement that fence.
CREATE TABLE public.household_domain_migrations (
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  source_version integer NOT NULL CHECK (source_version = 1),
  target_version integer NOT NULL CHECK (target_version = 2),
  source_snapshot jsonb NOT NULL CHECK (jsonb_typeof(source_snapshot) = 'object'),
  mappings jsonb NOT NULL CHECK (jsonb_typeof(mappings) = 'array'),
  applied_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (household_id, target_version)
);

ALTER TABLE public.household_domain_migrations ENABLE ROW LEVEL SECURITY;

-- The receipt contains private historical household data. Do not expose it
-- through PostgREST or Realtime, including to authenticated household members.
-- The future server-side migration must build its own authoritative snapshot.
REVOKE ALL ON TABLE public.household_domain_migrations
  FROM PUBLIC, anon, authenticated, service_role;

DO $verify_permissions$
DECLARE
  api_role text;
  privilege_name text;
  target regclass := 'public.household_domain_migrations'::regclass;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = target AND relrowsecurity) THEN
    RAISE EXCEPTION 'DOMAIN-01: migration ledger RLS is disabled';
  END IF;

  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    FOREACH privilege_name IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] LOOP
      IF has_table_privilege(api_role, target, privilege_name) THEN
        RAISE EXCEPTION 'DOMAIN-01: unexpected ledger privilege % / %', api_role, privilege_name;
      END IF;
      IF privilege_name IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES') AND
         has_any_column_privilege(api_role, target, privilege_name) THEN
        RAISE EXCEPTION 'DOMAIN-01: unexpected ledger column privilege % / %', api_role, privilege_name;
      END IF;
    END LOOP;
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
      AND tablename = 'household_domain_migrations') THEN
    RAISE EXCEPTION 'DOMAIN-01: migration ledger must not be published to Realtime';
  END IF;
END;
$verify_permissions$;

COMMIT;
