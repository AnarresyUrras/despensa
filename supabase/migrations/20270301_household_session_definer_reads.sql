-- Close the remaining direct read-only definer membership checks and the
-- paired personal restock preference write. Preserve original grants, return
-- contract and the no-retirement compatibility path. No new retirement,
-- settings cutover or provider change; the existing private floor is inert.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Exact latest original 20261217_storage_contract_gate.sql with session gate.
CREATE OR REPLACE FUNCTION public.get_household_storage_contract(p_household_id uuid)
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
  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO contract FROM public.household_storage_contracts c
  WHERE c.household_id = p_household_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Storage contract unavailable' USING ERRCODE = 'PT423';
  END IF;
  RETURN jsonb_build_object('version', contract.version, 'writesPaused', contract.writes_paused);
END;
$$;

-- Exact latest original 20261214_zzzzzzzzz_pet_restock_email.sql with session gate.
CREATE OR REPLACE FUNCTION public.get_restock_email_preference(p_household_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid := auth.uid();
BEGIN
  IF actor IS NULL OR NOT EXISTS (SELECT 1 FROM public.household_members m WHERE m.household_id=p_household_id AND m.user_id=actor) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  RETURN jsonb_build_object('enabled',coalesce((SELECT p.enabled FROM public.inventory_restock_email_preferences p
    WHERE p.household_id=p_household_id AND p.user_id=actor),false),
    'verified',EXISTS (SELECT 1 FROM auth.users u WHERE u.id=actor AND u.email_confirmed_at IS NOT NULL AND nullif(btrim(u.email),'') IS NOT NULL));
END;
$$;

-- Exact latest original 20261214_zzzzzzzzz_pet_restock_email.sql with session gate.
CREATE OR REPLACE FUNCTION public.set_restock_email_preference(p_household_id uuid,p_enabled boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid := auth.uid();
BEGIN
  IF actor IS NULL OR p_enabled IS NULL THEN RAISE EXCEPTION 'Invalid preference' USING ERRCODE='22023'; END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id=p_household_id AND m.user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  IF p_enabled AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=actor AND u.email_confirmed_at IS NOT NULL AND nullif(btrim(u.email),'') IS NOT NULL) THEN
    RAISE EXCEPTION 'Verified email required' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.inventory_restock_email_preferences(household_id,user_id,enabled) VALUES(p_household_id,actor,p_enabled)
    ON CONFLICT (household_id,user_id) DO UPDATE SET enabled=excluded.enabled,updated_at=clock_timestamp();
  RETURN public.get_restock_email_preference(p_household_id);
END;
$$;

COMMIT;
