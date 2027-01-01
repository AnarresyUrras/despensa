-- Additive session boundary; no existing membership gets a retirement floor.
-- No RPC or trigger can retire a household member yet. Coordinated legacy
-- cutoff and attachment grant revocation are separate release prerequisites.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE squiroo_mutation.membership_retirements (
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  retired_membership_id uuid NOT NULL,
  retired_at timestamptz NOT NULL,
  PRIMARY KEY(household_id,user_id)
);
ALTER TABLE squiroo_mutation.membership_retirements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON squiroo_mutation.membership_retirements FROM PUBLIC,anon,authenticated,service_role;

-- Read only the current signed session, not a caller-supplied UUID or JWT iat.
-- A refreshed session has the same creation time. No floor means the existing
-- protocol continues; a floor is written only by a future atomic retirement.
CREATE FUNCTION squiroo_mutation.readmission_session_ok(hid uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid:=auth.uid();
  floor_at timestamptz;
  sid text;
BEGIN
  IF actor IS NULL OR hid IS NULL THEN RETURN false; END IF;
  SELECT retired_at INTO floor_at FROM squiroo_mutation.membership_retirements r
    WHERE r.household_id=hid AND r.user_id=actor;
  IF NOT FOUND THEN RETURN true; END IF;
  sid:=auth.jwt()->>'session_id';
  IF sid IS NULL OR sid !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    RETURN false;
  END IF;
  RETURN EXISTS(SELECT 1 FROM auth.sessions s
    WHERE s.id=sid::uuid AND s.user_id=actor AND s.created_at>floor_at
      AND (s.not_after IS NULL OR s.not_after>now()));
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.readmission_session_ok(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Access (unlike join) also needs a live membership other than the retired
-- instance. When no floor exists the existing business/RLS check still
-- determines whether this user belongs to the home; do not make a new grant.
CREATE FUNCTION squiroo_mutation.allow_membership_session(hid uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid:=auth.uid();
  retired_mid uuid;
BEGIN
  IF actor IS NULL OR hid IS NULL THEN RETURN false; END IF;
  SELECT retired_membership_id INTO retired_mid
    FROM squiroo_mutation.membership_retirements r
    WHERE r.household_id=hid AND r.user_id=actor;
  IF NOT FOUND THEN RETURN true; END IF;
  RETURN squiroo_mutation.readmission_session_ok(hid)
    AND EXISTS(SELECT 1 FROM public.household_members m
      WHERE m.household_id=hid AND m.user_id=actor AND m.membership_id<>retired_mid);
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.allow_membership_session(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION squiroo_mutation.allow_membership_session(uuid) TO authenticated;

-- The restrictive row guard composes even with policies that formerly let a
-- caller see their own membership row. Invoker subqueries on membership
-- (including Storage and Realtime policies) now also obey this boundary.
CREATE POLICY household_members_session_guard ON public.household_members
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (squiroo_mutation.allow_membership_session(household_id));

CREATE OR REPLACE FUNCTION public.is_household_member(hid uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
  SELECT squiroo_mutation.allow_membership_session(hid)
    AND EXISTS(SELECT 1 FROM public.household_members m
      WHERE m.household_id=hid AND m.user_id=auth.uid());
$$;
REVOKE ALL ON FUNCTION public.is_household_member(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.is_household_member(uuid) TO authenticated;

-- Join is the bootstrap exception: unlike access, there may not yet be a
-- current membership. First find the invitation without a lock, lock an
-- existing caller membership before the household lock, then verify the same
-- still-active code and session. If a member already exists, return without
-- a conflicting insert that could wait on a concurrent retirement.
CREATE OR REPLACE FUNCTION public.join_household(invite_code text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid:=auth.uid();
  hid uuid;
  active_code text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Debes iniciar sesión'; END IF;
  SELECT h.id INTO hid FROM public.households h WHERE upper(h.join_code)=upper(invite_code);
  IF hid IS NULL THEN RAISE EXCEPTION 'Código de invitación no válido'; END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id=hid AND m.user_id=actor FOR KEY SHARE;
  SELECT h.join_code INTO active_code FROM public.households h WHERE h.id=hid FOR UPDATE;
  IF NOT FOUND OR active_code IS NULL OR upper(active_code) IS DISTINCT FROM upper(invite_code) THEN
    RAISE EXCEPTION 'Código de invitación no válido';
  END IF;
  IF NOT squiroo_mutation.readmission_session_ok(hid) THEN
    RAISE EXCEPTION 'Fresh household sign-in required' USING ERRCODE='42501';
  END IF;
  IF EXISTS(SELECT 1 FROM public.household_members m WHERE m.household_id=hid AND m.user_id=actor) THEN
    IF NOT squiroo_mutation.allow_membership_session(hid) THEN
      RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
    END IF;
    RETURN hid;
  END IF;
  INSERT INTO public.household_members(household_id,user_id,role)
    VALUES(hid,actor,'member') ON CONFLICT DO NOTHING;
  RETURN hid;
END;
$$;
REVOKE ALL ON FUNCTION public.join_household(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.join_household(text) TO authenticated;

-- Recheck session after locking the exact membership, before any receipt or
-- settings workflow. Preserve every original business guard and privilege.
CREATE OR REPLACE FUNCTION squiroo_mutation.lock_scope(
  p_household_id uuid,p_membership_id uuid,p_operation_id uuid
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  bound_instance uuid;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL OR p_membership_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_members m
    WHERE m.household_id=p_household_id AND m.user_id=actor
      AND m.membership_id=p_membership_id FOR KEY SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Fresh household sign-in required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=p_household_id AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;

  -- Reconciliation has no operation ID and never claims a receipt.
  IF p_operation_id IS NULL THEN RETURN; END IF;
  SELECT membership_id INTO bound_instance FROM squiroo_mutation.operation_memberships
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF bound_instance IS DISTINCT FROM p_membership_id THEN
      RAISE EXCEPTION 'Operation membership unavailable' USING ERRCODE='42501';
    END IF;
  ELSE
    -- Do not silently adopt a legacy receipt with unknown provenance.
    IF EXISTS(SELECT 1 FROM public.inventory_operations
      WHERE household_id=p_household_id AND operation_id=p_operation_id) THEN
      RAISE EXCEPTION 'Operation membership unavailable' USING ERRCODE='42501';
    END IF;
    INSERT INTO squiroo_mutation.operation_memberships(household_id,operation_id,membership_id)
      VALUES(p_household_id,p_operation_id,p_membership_id);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.lock_scope(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION squiroo_mutation.lock_scope(uuid,uuid,uuid) TO authenticated;


-- Preserve the existing upload path validation and contract lock.
CREATE OR REPLACE FUNCTION squiroo_mutation.allow_scoped_recipe_upload(p_name text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid:=auth.uid();
  parts text[];
BEGIN
  IF actor IS NULL THEN RETURN false; END IF;
  parts:=regexp_match(p_name,'^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/recipes/member-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|pdf)$');
  IF parts IS NULL THEN RETURN false; END IF;
  PERFORM 1 FROM public.household_members m
    WHERE m.household_id=parts[1]::uuid AND m.user_id=actor AND m.membership_id=parts[2]::uuid FOR KEY SHARE;
  IF NOT FOUND OR NOT squiroo_mutation.allow_membership_session(parts[1]::uuid) THEN RETURN false; END IF;
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=parts[1]::uuid AND version=2 AND NOT writes_paused FOR SHARE;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.allow_scoped_recipe_upload(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION squiroo_mutation.allow_scoped_recipe_upload(text) TO authenticated;

COMMIT;
