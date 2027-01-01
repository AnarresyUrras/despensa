-- Disposable API experiment only; never install in a hosted project.
-- The runner verifies an empty isolated stack and drops all DDL afterwards.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) OR EXISTS(SELECT 1 FROM auth.users) THEN
    RAISE EXCEPTION 'Isolated empty database required';
  END IF;
END
$guard$;
CREATE SCHEMA squiroo_session_test;
REVOKE ALL ON SCHEMA squiroo_session_test FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA squiroo_session_test TO authenticated;

-- Preserve the latest retirement instant per household/account. This is not
-- a global Auth revocation. Absence of a row preserves the legacy protocol.
CREATE TABLE squiroo_session_test.retirements (
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  retired_membership_id uuid NOT NULL,
  retired_at timestamptz NOT NULL,
  PRIMARY KEY(household_id,user_id)
);
ALTER TABLE squiroo_session_test.retirements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON squiroo_session_test.retirements FROM PUBLIC,anon,authenticated,service_role;

-- Only the signed JWT session ID is accepted, not iat, browser metadata,
-- a caller-supplied UUID or refreshed token timestamp. Look up the actual
-- Auth session creation time and account. A fresh sign-in is necessary
-- after retirement, and a new current membership is also necessary.
CREATE FUNCTION squiroo_session_test.allow_current(hid uuid,uid uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  retired squiroo_session_test.retirements%ROWTYPE;
  sid text;
BEGIN
  IF auth.uid() IS NULL OR uid IS DISTINCT FROM auth.uid() OR hid IS NULL THEN
    RETURN false;
  END IF;
  SELECT * INTO retired FROM squiroo_session_test.retirements r
    WHERE r.household_id=hid AND r.user_id=uid;
  IF NOT FOUND THEN RETURN true; END IF;
  sid:=auth.jwt()->>'session_id';
  IF sid IS NULL OR sid !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    RETURN false;
  END IF;
  RETURN EXISTS(SELECT 1 FROM auth.sessions s
    WHERE s.id=sid::uuid AND s.user_id=uid AND s.created_at>retired.retired_at
      AND (s.not_after IS NULL OR s.not_after>now()))
    AND EXISTS(SELECT 1 FROM public.household_members m
      WHERE m.household_id=hid AND m.user_id=uid
        AND m.membership_id<>retired.retired_membership_id);
END;
$$;
REVOKE ALL ON FUNCTION squiroo_session_test.allow_current(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION squiroo_session_test.allow_current(uuid,uuid) TO authenticated;

-- Intentionally limited to two existing personal-state routes for proof.
-- Not a production access boundary, and not an implementation of removal.
CREATE POLICY session_prototype_preferences ON public.notification_preferences
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (squiroo_session_test.allow_current(household_id,user_id))
  WITH CHECK (squiroo_session_test.allow_current(household_id,user_id));
CREATE POLICY session_prototype_state ON public.notification_personal_state
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (squiroo_session_test.allow_current(household_id,user_id))
  WITH CHECK (squiroo_session_test.allow_current(household_id,user_id));
COMMIT;
