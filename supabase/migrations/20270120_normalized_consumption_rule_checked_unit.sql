-- Check the canonical unit for normalized stock without changing saved rules.
-- Existing membership, unit, revision, settlement and v1 behavior stay intact.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.save_inventory_consumption_rule_checked(
  p_household_id uuid, p_stock_id text, p_expected_unit text,
  p_expected_revision uuid, p_rule jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  actual_unit text;
  stock jsonb;
  contract public.household_storage_contracts%ROWTYPE;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members m
    WHERE m.household_id = p_household_id AND m.user_id = actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO contract FROM public.household_storage_contracts WHERE household_id=p_household_id FOR SHARE;
  IF FOUND AND contract.writes_paused THEN RAISE EXCEPTION 'Storage writes paused' USING ERRCODE='PT423'; END IF;
  PERFORM 1 FROM public.households h WHERE h.id = p_household_id FOR NO KEY UPDATE;
  SELECT i.data INTO stock FROM public.household_items i
    WHERE i.household_id = p_household_id AND i.id = p_stock_id AND i.kind = 'stock' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stock item not found' USING ERRCODE = 'P0002'; END IF;
  actual_unit := CASE WHEN contract.version=2
    THEN public._storage_v2_consumption_view(p_household_id,stock)->>'unit'
    ELSE stock->>'unit' END;
  IF btrim(coalesce(p_expected_unit,'')) = '' OR actual_unit IS DISTINCT FROM p_expected_unit THEN
    RAISE EXCEPTION 'Stock unit changed; reload before editing' USING ERRCODE = '22023';
  END IF;
  RETURN public.save_inventory_consumption_rule(p_household_id,p_stock_id,p_expected_revision,p_rule);
END;
$$;
REVOKE ALL ON FUNCTION public.save_inventory_consumption_rule_checked(uuid,text,text,uuid,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_inventory_consumption_rule_checked(uuid,text,text,uuid,jsonb) TO authenticated;
COMMIT;
