-- DOMAIN-01 (#70): prepare the server-side domain write fence.
-- Requires the protected migration ledger and source helper.
-- No household is migrated. Every existing and new household starts at v1.
-- Version 2 deliberately blocks ALL household data writes until the reviewed
-- v2 RPC authorization path is installed. Do not activate v2 with this file.

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;

-- Prevent a household from being created between backfill and trigger setup.
LOCK TABLE public.households IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE public.household_domain_versions (
  household_id uuid PRIMARY KEY REFERENCES public.households(id) ON DELETE CASCADE,
  domain_version integer NOT NULL DEFAULT 1 CHECK (domain_version IN (1, 2))
);
ALTER TABLE public.household_domain_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.household_domain_versions
  FROM PUBLIC, anon, authenticated, service_role;

-- No cutover has been implemented yet. Do not misclassify migrated households.
DO $guard$
BEGIN
  IF EXISTS (SELECT 1 FROM public.household_domain_migrations) THEN
    RAISE EXCEPTION 'DOMAIN-01: unexpected completed migration before fence installation';
  END IF;
END;
$guard$;

INSERT INTO public.household_domain_versions (household_id)
SELECT id FROM public.households;

CREATE FUNCTION public._initialize_household_domain_version()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  INSERT INTO public.household_domain_versions (household_id) VALUES (NEW.id);
  RETURN NEW;
END;
$function$;

CREATE TRIGGER domain01_initialize_version
AFTER INSERT ON public.households
FOR EACH ROW EXECUTE FUNCTION public._initialize_household_domain_version();

CREATE FUNCTION public._guard_household_domain_write()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  target_hid uuid;
  active_version integer;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.household_id IS DISTINCT FROM OLD.household_id THEN
    RAISE EXCEPTION 'DOMAIN-01: household reassignment is not allowed' USING ERRCODE = '22023';
  END IF;

  IF TG_OP = 'DELETE' THEN
    target_hid := OLD.household_id;
    -- Allow FK cleanup when the parent household itself is being deleted.
    -- Client roles cannot delete households or directly write version markers.
    IF NOT EXISTS (SELECT 1 FROM public.households WHERE id = target_hid) THEN
      RETURN OLD;
    END IF;
  ELSE
    target_hid := NEW.household_id;
  END IF;

  -- A separate marker avoids upgrading locks on the household row used by
  -- existing inventory/shopping RPCs. The future cutover must take FOR UPDATE
  -- on this same marker before reading/replacing source rows, then set v2 last.
  -- Concurrent old writes either finish before cutover, observe v2 after it,
  -- or fail with a transaction conflict; they cannot use a stale version.
  SELECT v.domain_version INTO active_version
    FROM public.household_domain_versions v
    WHERE v.household_id = target_hid
    FOR SHARE;

  IF NOT FOUND OR active_version IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'DOMAIN-01: household write requires a compatible domain version'
      USING ERRCODE = '55000';
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;

-- Applies to direct DML and existing SECURITY DEFINER RPC writes alike.
CREATE TRIGGER domain01_guard_write
BEFORE INSERT OR UPDATE OR DELETE ON public.household_items
FOR EACH ROW EXECUTE FUNCTION public._guard_household_domain_write();
CREATE TRIGGER domain01_guard_write
BEFORE INSERT OR UPDATE OR DELETE ON public.household_data
FOR EACH ROW EXECUTE FUNCTION public._guard_household_domain_write();

REVOKE ALL ON FUNCTION public._initialize_household_domain_version(),
  public._guard_household_domain_write() FROM PUBLIC, anon, authenticated, service_role;

DO $verify$
DECLARE
  api_role text;
  privilege_name text;
  target regclass := 'public.household_domain_versions'::regclass;
BEGIN
  IF EXISTS (SELECT 1 FROM public.households h LEFT JOIN public.household_domain_versions v
    ON v.household_id = h.id WHERE v.domain_version IS DISTINCT FROM 1) THEN
    RAISE EXCEPTION 'DOMAIN-01: version initialization incomplete';
  END IF;
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    FOREACH privilege_name IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] LOOP
      IF has_table_privilege(api_role, target, privilege_name) THEN
        RAISE EXCEPTION 'DOMAIN-01: unexpected version table privilege';
      END IF;
      IF privilege_name IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES') AND
         has_any_column_privilege(api_role, target, privilege_name) THEN
        RAISE EXCEPTION 'DOMAIN-01: unexpected version column privilege';
      END IF;
    END LOOP;
    IF has_function_privilege(api_role, 'public._initialize_household_domain_version()', 'EXECUTE')
       OR has_function_privilege(api_role, 'public._guard_household_domain_write()', 'EXECUTE') THEN
      RAISE EXCEPTION 'DOMAIN-01: unexpected fence helper permission';
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime'
    AND schemaname = 'public' AND tablename = 'household_domain_versions') THEN
    RAISE EXCEPTION 'DOMAIN-01: version table must not be published';
  END IF;
END;
$verify$;

COMMIT;
