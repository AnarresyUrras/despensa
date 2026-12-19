-- BUG-143 (07A): additive, inactive-by-default storage compatibility gate.
-- Test on a disposable Supabase project first. This migration does NOT
-- pause a household, promote a version or migrate inventory rows.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- A separate gate row avoids contending with the existing household row
-- locks used by inventory and pet RPCs. No API role may change this state.
LOCK TABLE public.households IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE public.household_storage_contracts (
  household_id uuid PRIMARY KEY REFERENCES public.households(id) ON DELETE CASCADE,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  writes_paused boolean NOT NULL DEFAULT false
);

ALTER TABLE public.household_storage_contracts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.household_storage_contracts FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public._initialize_household_storage_contract()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO public.household_storage_contracts(household_id) VALUES (NEW.id);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._initialize_household_storage_contract()
  FROM PUBLIC, anon, authenticated, service_role;

-- Install while household creation is locked and backfill every existing
-- household in the same transaction. New households remain legacy v1.
CREATE TRIGGER household_storage_contract_initialize
  AFTER INSERT ON public.households
  FOR EACH ROW EXECUTE FUNCTION public._initialize_household_storage_contract();

INSERT INTO public.household_storage_contracts(household_id)
  SELECT id FROM public.households;

CREATE FUNCTION public.get_household_storage_contract(p_household_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  contract public.household_storage_contracts%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.household_members m
    WHERE m.household_id = p_household_id AND m.user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO contract FROM public.household_storage_contracts c
  WHERE c.household_id = p_household_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Storage contract unavailable' USING ERRCODE = 'PT423';
  END IF;
  RETURN jsonb_build_object('version', contract.version, 'writesPaused', contract.writes_paused);
END;
$$;

REVOKE ALL ON FUNCTION public.get_household_storage_contract(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_household_storage_contract(uuid) TO authenticated;

CREATE FUNCTION public._assert_legacy_storage_write_allowed(p_household_id uuid, p_deleting boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  contract public.household_storage_contracts%ROWTYPE;
BEGIN
  -- Parent deletion is an administrator-only lifecycle action. Preserve
  -- existing cascades after the parent is deleted; an ordinary child delete
  -- while the household still exists must pass the gate.
  IF p_deleting AND NOT EXISTS (SELECT 1 FROM public.households h WHERE h.id = p_household_id) THEN
    RETURN;
  END IF;

  -- Hold a shared row lock through transaction commit, not merely a read of
  -- a flag. A separate short administrator transaction changing the gate
  -- waits for those writes, and later writers see the updated state.
  SELECT * INTO contract FROM public.household_storage_contracts c
  WHERE c.household_id = p_household_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Storage contract unavailable' USING ERRCODE = 'PT423';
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

CREATE FUNCTION public._guard_legacy_storage_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  hid uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public._assert_legacy_storage_write_allowed(NEW.household_id, false);
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM public._assert_legacy_storage_write_allowed(OLD.household_id, true);
    RETURN OLD;
  ELSE
    -- Lock both scopes when the household ID changes; no bypass by moving
    -- a record from a paused household into an active one (or vice versa).
    FOR hid IN SELECT DISTINCT x.household_id
      FROM unnest(ARRAY[OLD.household_id, NEW.household_id]) AS x(household_id)
      ORDER BY x.household_id
    LOOP
      PERFORM public._assert_legacy_storage_write_allowed(hid, false);
    END LOOP;
    RETURN NEW;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public._guard_legacy_storage_write()
  FROM PUBLIC, anon, authenticated, service_role;

-- The same gate covers direct client writes, legacy archive initialization,
-- privileged RPCs, idempotency receipts and scheduled inventory changes.
-- Do not use auth.role()/current_user or client-provided headers as bypasses.
CREATE TRIGGER aa_storage_contract_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.household_items
  FOR EACH ROW EXECUTE FUNCTION public._guard_legacy_storage_write();

CREATE TRIGGER aa_storage_contract_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.household_data
  FOR EACH ROW EXECUTE FUNCTION public._guard_legacy_storage_write();

CREATE TRIGGER aa_storage_contract_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.inventory_operations
  FOR EACH ROW EXECUTE FUNCTION public._guard_legacy_storage_write();

CREATE TRIGGER aa_storage_contract_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.inventory_consumption_rules
  FOR EACH ROW EXECUTE FUNCTION public._guard_legacy_storage_write();

CREATE TRIGGER aa_storage_contract_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.inventory_restock_episodes
  FOR EACH ROW EXECUTE FUNCTION public._guard_legacy_storage_write();

COMMIT;
