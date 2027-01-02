-- Ownership and invitation lifecycle: pin the current actor and the exact
-- transfer target before taking the household lock. No removal or strict
-- activation; the legacy no-floor path and current public ACLs remain.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Non-exposed invoker helper, callable only from authorized definer
-- routines. Early owner lookup prevents an outsider from locking a target
-- row; authorization is rechecked using the locked rows.
CREATE FUNCTION squiroo_mutation.lock_transfer_members(hid uuid,expected_mid uuid,target_mid uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid:=auth.uid();
  member_row record;
  actor_found boolean:=false;
  target_found boolean:=false;
BEGIN
  IF actor IS NULL OR hid IS NULL OR target_mid IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.household_members m
    WHERE m.household_id=hid AND m.user_id=actor AND m.role='owner'
      AND (expected_mid IS NULL OR m.membership_id=expected_mid)
  ) THEN RAISE EXCEPTION 'Ownership transfer not permitted' USING ERRCODE='42501'; END IF;
  -- Same immutable identity order for all competing transfers. Do not
  -- upgrade a household lock and then wait for a target membership.
  FOR member_row IN
    SELECT m.user_id,m.membership_id,m.role FROM public.household_members m
    WHERE m.household_id=hid AND (m.user_id=actor OR m.membership_id=target_mid)
    ORDER BY m.membership_id FOR NO KEY UPDATE
  LOOP
    IF member_row.user_id=actor AND member_row.role='owner'
      AND (expected_mid IS NULL OR member_row.membership_id=expected_mid) THEN
      actor_found:=true;
    ELSIF member_row.user_id<>actor AND member_row.membership_id=target_mid
      AND member_row.role='member' THEN
      target_found:=true;
    END IF;
  END LOOP;
  IF NOT actor_found OR NOT squiroo_mutation.allow_membership_session(hid) THEN
    RAISE EXCEPTION 'Ownership transfer not permitted' USING ERRCODE='42501';
  END IF;
  IF NOT target_found THEN
    RAISE EXCEPTION 'Target membership unavailable' USING ERRCODE='PT409';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.lock_transfer_members(uuid,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION public.change_household_invitation(p_household_id uuid,p_expected_revision uuid,p_enable boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  current_revision uuid;
  next_revision uuid := gen_random_uuid();
  next_code text;
BEGIN
  IF actor IS NULL OR p_enable IS NULL THEN
    RAISE EXCEPTION 'Invitation change not permitted' USING ERRCODE='42501';
  END IF;

  PERFORM 1 FROM public.household_members m
    WHERE m.household_id=p_household_id AND m.user_id=actor AND m.role='owner' FOR KEY SHARE;
  IF NOT FOUND OR NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Invitation change not permitted' USING ERRCODE='42501';
  END IF;

  -- Serialize with joining and later membership lifecycle operations.
  SELECT h.invitation_revision INTO current_revision FROM public.households h
    WHERE h.id=p_household_id AND EXISTS(
      SELECT 1 FROM public.household_members m
      WHERE m.household_id=h.id AND m.user_id=actor AND m.role='owner'
    ) FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(
    SELECT 1 FROM public.household_members m
    WHERE m.household_id=p_household_id AND m.user_id=actor AND m.role='owner'
  ) THEN
    RAISE EXCEPTION 'Invitation change not permitted' USING ERRCODE='42501';
  END IF;
  IF current_revision IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'Invitation changed; reload before continuing' USING ERRCODE='PT409';
  END IF;

  IF p_enable THEN
    next_code := upper(replace(gen_random_uuid()::text,'-',''));
  END IF;
  UPDATE public.households SET join_code=next_code,invitation_revision=next_revision WHERE id=p_household_id;
  RETURN jsonb_build_object('role','owner','code',next_code,'revision',next_revision);
END;
$$;

CREATE OR REPLACE FUNCTION public.transfer_household_ownership(
  p_household_id uuid,p_expected_revision uuid,p_target_membership_id uuid
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  current_owner uuid;
  current_revision uuid;
  target_user uuid;
  next_revision uuid := gen_random_uuid();
BEGIN
  IF actor IS NULL OR p_target_membership_id IS NULL THEN
    RAISE EXCEPTION 'Ownership transfer not permitted' USING ERRCODE='42501';
  END IF;
  PERFORM squiroo_mutation.lock_transfer_members(p_household_id,NULL,p_target_membership_id);
  SELECT h.created_by,h.ownership_revision INTO current_owner,current_revision
  FROM public.households h
  WHERE h.id=p_household_id AND h.created_by=actor
    AND EXISTS(SELECT 1 FROM public.household_members m
      WHERE m.household_id=h.id AND m.user_id=actor AND m.role='owner')
  FOR UPDATE;
  IF NOT FOUND OR current_owner IS DISTINCT FROM actor
    OR NOT EXISTS(SELECT 1 FROM public.household_members m
      WHERE m.household_id=p_household_id AND m.user_id=actor AND m.role='owner') THEN
    RAISE EXCEPTION 'Ownership transfer not permitted' USING ERRCODE='42501';
  END IF;
  IF current_revision IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'Ownership changed; reload before continuing' USING ERRCODE='PT409';
  END IF;
  SELECT m.user_id INTO target_user FROM public.household_members m
    WHERE m.household_id=p_household_id AND m.membership_id=p_target_membership_id
      AND m.role='member' AND m.user_id<>actor
    FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target membership unavailable' USING ERRCODE='PT409';
  END IF;

  UPDATE public.household_members SET role='member'
    WHERE household_id=p_household_id AND user_id=actor AND role='owner';
  IF NOT FOUND THEN RAISE EXCEPTION 'Ownership changed' USING ERRCODE='PT409'; END IF;
  UPDATE public.household_members SET role='owner'
    WHERE household_id=p_household_id AND user_id=target_user
      AND membership_id=p_target_membership_id AND role='member';
  IF NOT FOUND THEN RAISE EXCEPTION 'Target membership changed' USING ERRCODE='PT409'; END IF;

  -- created_by is the existing ownership foreign key (including historical
  -- cascade semantics). Reassign it in the same transaction. Do not delete
  -- users or households here. Invalidate stale invitation administration
  -- without rotating/disclosing the actual current invitation.
  UPDATE public.households SET created_by=target_user,ownership_revision=next_revision,
    invitation_revision=gen_random_uuid()
    WHERE id=p_household_id;
  RETURN public.get_household_membership(p_household_id);
END;
$$;

-- Fixed scoped route, keeps the contract check formerly performed by
-- lock_scope, but first acquires both membership locks. The original
-- routine revalidates the exact current owner/target and revision.
CREATE FUNCTION squiroo_mutation.run_scoped_ownership_transfer(
  hid uuid,mid uuid,expected_revision uuid,target_mid uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF mid IS NULL THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  PERFORM squiroo_mutation.lock_transfer_members(hid,mid,target_mid);
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=hid AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
  RETURN public.transfer_household_ownership(hid,expected_revision,target_mid);
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.run_scoped_ownership_transfer(uuid,uuid,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION squiroo_mutation.run_scoped_ownership_transfer(uuid,uuid,uuid,uuid) TO authenticated;


CREATE OR REPLACE FUNCTION public.membership_transfer_household_ownership(p_household_id uuid,p_membership_id uuid,p_expected_revision uuid,p_target_membership_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  RETURN squiroo_mutation.run_scoped_ownership_transfer(
    p_household_id,p_membership_id,p_expected_revision,p_target_membership_id);
END;
$$;

COMMIT;
