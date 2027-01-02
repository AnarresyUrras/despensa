-- Invitation lifecycle is independent from membership removal. Existing members
-- retain access; only an owner can rotate or disable future invitations.
BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE public.households
  ALTER COLUMN join_code DROP NOT NULL,
  ALTER COLUMN join_code SET DEFAULT upper(replace(gen_random_uuid()::text,'-','')),
  ADD COLUMN invitation_revision uuid NOT NULL DEFAULT gen_random_uuid();

-- Remember issued codes for the lifetime of the household. Hashes are internal
-- and cannot be queried by any API role; codes cannot be issued again even
-- after rotation. Cleanup follows deletion of the household itself.
CREATE TABLE public.household_issued_invites (
  code_digest bytea PRIMARY KEY,
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE
);
CREATE INDEX household_issued_invites_home_idx ON public.household_issued_invites(household_id);
ALTER TABLE public.household_issued_invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.household_issued_invites FROM PUBLIC,anon,authenticated,service_role;

INSERT INTO public.household_issued_invites(code_digest,household_id)
  SELECT sha256(convert_to(upper(join_code),'UTF8')),id
  FROM public.households WHERE join_code IS NOT NULL;

CREATE FUNCTION public._remember_household_invite()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NEW.join_code IS NOT NULL AND
     (TG_OP='INSERT' OR NEW.join_code IS DISTINCT FROM OLD.join_code) THEN
    INSERT INTO public.household_issued_invites(code_digest,household_id)
      VALUES(sha256(convert_to(upper(NEW.join_code),'UTF8')),NEW.id);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._remember_household_invite() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER household_remember_invite AFTER INSERT OR UPDATE OF join_code ON public.households
  FOR EACH ROW EXECUTE FUNCTION public._remember_household_invite();

-- An authenticated read is subject to existing RLS and returns only the
-- caller's own role. No access to other membership or authentication records.
CREATE FUNCTION public.get_household_invitation(p_household_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object('role',m.role,'code',h.join_code,'revision',h.invitation_revision)
  FROM public.household_members m JOIN public.households h ON h.id=m.household_id
  WHERE m.household_id=p_household_id AND m.user_id=auth.uid();
$$;
REVOKE ALL ON FUNCTION public.get_household_invitation(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_household_invitation(uuid) TO authenticated;

CREATE FUNCTION public.change_household_invitation(p_household_id uuid,p_expected_revision uuid,p_enable boolean)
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
REVOKE ALL ON FUNCTION public.change_household_invitation(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.change_household_invitation(uuid,uuid,boolean) TO authenticated;

-- Acquire the same household row lock and recheck the code before membership
-- insertion. A completed rotation/revocation cannot admit somebody using an
-- obsolete invitation. Preserve the existing case-insensitive join contract.
CREATE OR REPLACE FUNCTION public.join_household(invite_code text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  hid uuid;
  active_code text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Debes iniciar sesión'; END IF;
  SELECT id,join_code INTO hid,active_code FROM public.households
    WHERE upper(join_code)=upper(invite_code) FOR UPDATE;
  IF hid IS NULL OR upper(active_code) IS DISTINCT FROM upper(invite_code) THEN
    RAISE EXCEPTION 'Código de invitación no válido';
  END IF;
  INSERT INTO public.household_members(household_id,user_id,role)
    VALUES(hid,actor,'member') ON CONFLICT DO NOTHING;
  RETURN hid;
END;
$$;

COMMIT;
