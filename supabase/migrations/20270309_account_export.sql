-- #321: narrow account-profile download only. No account or household writes.
-- Deliberately dormant: the server RPC has no API role grant. A separate
-- reviewed activation must grant authenticated execution and enable the UI.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.export_own_account_profile()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid:=auth.uid();
  sid text:=auth.jwt()->>'session_id';
  issued timestamptz:=statement_timestamp();
  profile jsonb;
BEGIN
  IF actor IS NULL OR auth.jwt()->>'role' IS DISTINCT FROM 'authenticated'
     OR sid IS NULL OR sid !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    RAISE EXCEPTION 'Recent authentication required' USING ERRCODE='PT401';
  END IF;

  -- Authorization and export share the same database statement snapshot.
  -- JWT refresh does not create a new auth.sessions row and therefore cannot
  -- extend this 15 minute recent-login window. A revoked or expired session
  -- does not qualify. Only enumerated fields from the authenticated user.
  SELECT jsonb_build_object(
    'userId',u.id,
    'email',u.email,
    'emailConfirmedAt',to_char(u.email_confirmed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'createdAt',to_char(u.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'updatedAt',to_char(u.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
  ) INTO profile
  FROM auth.users u
  JOIN auth.sessions s ON s.user_id=u.id AND s.id=sid::uuid
  WHERE u.id=actor AND u.is_anonymous IS FALSE
    AND s.created_at BETWEEN issued-interval '15 minutes' AND issued
    AND (s.not_after IS NULL OR s.not_after>issued);

  IF profile IS NULL THEN
    RAISE EXCEPTION 'Recent authentication required' USING ERRCODE='PT401';
  END IF;
  RETURN jsonb_build_object(
    'schemaVersion',1,
    'scope','own_account_profile',
    'generatedAt',to_char(issued AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'account',profile,
    'omissions',jsonb_build_array('household_data','personal_household_preferences',
      'attachments','browser_data','provider_support_logs','credentials_and_security_secrets')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.export_own_account_profile() FROM PUBLIC,anon,authenticated,service_role;
DO $verify$
BEGIN
 IF has_function_privilege('anon','public.export_own_account_profile()','EXECUTE')
    OR has_function_privilege('authenticated','public.export_own_account_profile()','EXECUTE')
    OR has_function_privilege('service_role','public.export_own_account_profile()','EXECUTE') THEN
   RAISE EXCEPTION 'Account profile export is not dormant';
 END IF;
END;
$verify$;
COMMIT;
