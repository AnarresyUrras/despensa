-- Prepare stable membership-instance identifiers and atomic transfer of
-- ownership. This migration does NOT implement removal, leaving or deletion.
BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE public.household_members
  ADD COLUMN membership_id uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD CONSTRAINT household_members_membership_id_key UNIQUE(membership_id);
ALTER TABLE public.households
  ADD COLUMN ownership_revision uuid NOT NULL DEFAULT gen_random_uuid();

-- The invariant must not be repaired automatically in a populated database.
-- A deployment with inconsistent owner records needs a separately reviewed fix.
DO $guard$
BEGIN
  IF EXISTS(
    SELECT 1 FROM public.households h
    WHERE (SELECT count(*) FROM public.household_members m
           WHERE m.household_id=h.id AND m.role='owner')<>1
       OR NOT EXISTS(SELECT 1 FROM public.household_members m
                     WHERE m.household_id=h.id AND m.user_id=h.created_by AND m.role='owner')
  ) THEN
    RAISE EXCEPTION 'Household ownership requires review before transfer migration';
  END IF;
END;
$guard$;
CREATE UNIQUE INDEX household_members_one_owner ON public.household_members(household_id) WHERE role='owner';

CREATE FUNCTION public._preserve_membership_identity()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NEW.membership_id IS DISTINCT FROM OLD.membership_id
    OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.household_id IS DISTINCT FROM OLD.household_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Membership identity is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._preserve_membership_identity() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER household_preserve_member_identity BEFORE UPDATE ON public.household_members
  FOR EACH ROW EXECUTE FUNCTION public._preserve_membership_identity();

-- A member sees the role and opaque instance code of others in their own
-- household only, never email, Auth user metadata or unrelated IDs.
CREATE FUNCTION public.get_household_membership(p_household_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object(
    'revision',h.ownership_revision,
    'members',jsonb_agg(jsonb_build_object('id',m.membership_id,'role',m.role,'self',m.user_id=auth.uid())
      ORDER BY m.created_at,m.membership_id)
  )
  FROM public.households h JOIN public.household_members m ON m.household_id=h.id
  WHERE h.id=p_household_id AND public.is_household_member(h.id)
  GROUP BY h.id,h.ownership_revision;
$$;
REVOKE ALL ON FUNCTION public.get_household_membership(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_household_membership(uuid) TO authenticated;

-- An RPC is required: clients must not receive direct UPDATE access to roles
-- or households. Serialize with invitation changes and join_household, check
-- the live role and the expected snapshot revision after acquiring the lock.
CREATE FUNCTION public.transfer_household_ownership(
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
REVOKE ALL ON FUNCTION public.transfer_household_ownership(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.transfer_household_ownership(uuid,uuid,uuid) TO authenticated;

COMMIT;
