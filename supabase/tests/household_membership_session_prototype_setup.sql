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
-- 20270320 moved the exact writer DML from an INVOKER to a narrow
-- private DEFINER guarded by the actual membership retirement floor. That
-- implementation must not consult this historical prototype's fake floor.
-- Keep the original RLS proof on real Auth/PostgREST by testing exact
-- original INVOKER bodies via disposable public endpoints. They are never
-- used by the real boundary run and are dropped in the runner's finally.
DO $historical$
DECLARE target regprocedure; expected_hash text; declaration text; source text;
BEGIN
  FOR target,expected_hash,declaration IN VALUES
    ('squiroo_mutation.write_notification_preferences_scoped(uuid,uuid,integer,integer,integer,boolean,boolean,boolean,boolean,boolean)'::regprocedure,
      '4e69be65d726058dcc6e75705d5e585a850f011d73129ecfc0f661573b9e9a8c',
      $decl$CREATE FUNCTION public.test_session_write_notification_preferences(p_household_id uuid,p_membership_id uuid,
  p_expiry_days integer,p_freezer_days integer,p_offer_days integer,p_expiry boolean,p_freezer boolean,p_low boolean,p_restock boolean,p_offer boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp$decl$),
    ('squiroo_mutation.write_notification_state_scoped(uuid,uuid,text,text,timestamptz,timestamptz)'::regprocedure,
      '3251eabf3075a55068bd9c99da3f67340f88615cbd80f1b9c0ebf8d32cb74b05',
      $decl$CREATE FUNCTION public.test_session_write_notification_state(p_household_id uuid,p_membership_id uuid,
  p_notification_key text,p_status text,p_changed_at timestamptz,p_snoozed_until timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp$decl$)
  LOOP
    SELECT prosrc INTO STRICT source FROM pg_proc WHERE oid=target AND prosecdef
      AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)
      AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']::text[];
    IF encode(sha256(convert_to(source,'UTF8')),'hex') IS DISTINCT FROM expected_hash THEN
      RAISE EXCEPTION 'Unexpected historical notification writer body: %',target;
    END IF;
    EXECUTE declaration||' AS '||quote_literal(source);
  END LOOP;
END $historical$;
REVOKE ALL ON FUNCTION public.test_session_write_notification_preferences(uuid,uuid,integer,integer,integer,boolean,boolean,boolean,boolean,boolean),
  public.test_session_write_notification_state(uuid,uuid,text,text,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.test_session_write_notification_preferences(uuid,uuid,integer,integer,integer,boolean,boolean,boolean,boolean,boolean),
  public.test_session_write_notification_state(uuid,uuid,text,text,timestamptz,timestamptz) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
