-- No migration is started by installing this infrastructure.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.household_storage_migration_transactions (
  household_id uuid PRIMARY KEY REFERENCES public.households(id) ON DELETE CASCADE,
  transaction_id xid8 NOT NULL
);
ALTER TABLE public.household_storage_migration_transactions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.household_storage_migration_transactions FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public._assert_legacy_storage_write_allowed(p_household_id uuid, p_deleting boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  contract public.household_storage_contracts%ROWTYPE;
BEGIN
  IF p_deleting AND NOT EXISTS (SELECT 1 FROM public.households h WHERE h.id = p_household_id) THEN
    RETURN;
  END IF;
  SELECT * INTO contract FROM public.household_storage_contracts c
  WHERE c.household_id = p_household_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Storage contract unavailable' USING ERRCODE = 'PT423';
  END IF;
  -- Only a private marker belonging to this household and transaction can
  -- authorize migration writes. Client-controlled settings are not trusted.
  IF contract.writes_paused AND EXISTS (
    SELECT 1 FROM public.household_storage_migration_transactions m
    WHERE m.household_id = p_household_id
      AND m.transaction_id = pg_current_xact_id_if_assigned()
  ) THEN
    RETURN;
  END IF;
  IF contract.version <> 1 THEN
    RAISE EXCEPTION 'Storage schema upgrade required' USING ERRCODE = 'PT426';
  END IF;
  IF contract.writes_paused THEN
    RAISE EXCEPTION 'Storage writes paused for migration' USING ERRCODE = 'PT423';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public._assert_legacy_storage_write_allowed(uuid,boolean)
  FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
