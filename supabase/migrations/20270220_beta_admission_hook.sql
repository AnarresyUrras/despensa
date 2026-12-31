-- Install only. Enabling the Before User Created Auth Hook is a separate,
-- explicitly approved configuration decision; existing login stays unaffected.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE SCHEMA squiroo_beta;
REVOKE ALL ON SCHEMA squiroo_beta FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA squiroo_beta TO supabase_auth_admin;

CREATE TABLE squiroo_beta.admission (
  email_digest bytea PRIMARY KEY CHECK(octet_length(email_digest)=32),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  valid_until timestamptz NOT NULL,
  CHECK(valid_until>created_at AND valid_until<=created_at+interval '30 days')
);
ALTER TABLE squiroo_beta.admission ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE squiroo_beta.admission FROM PUBLIC,anon,authenticated,service_role,supabase_auth_admin;
GRANT SELECT ON TABLE squiroo_beta.admission TO supabase_auth_admin;
CREATE POLICY "auth hook may read beta admission" ON squiroo_beta.admission
  FOR SELECT TO supabase_auth_admin USING (true);

-- The event is supplied by Auth, not exposed to browser/API callers. Only the
-- exact normalized email is compared; never authorize using user_metadata.
CREATE FUNCTION public.check_beta_admission(event jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  requested_email text;
  denied constant jsonb := '{"error":{"http_code":403,"message":"Registration is currently by invitation."}}';
BEGIN
  IF event#>>'{metadata,name}' IS DISTINCT FROM 'before-user-created'
    OR jsonb_typeof(event#>'{user,email}') IS DISTINCT FROM 'string'
    OR event#>'{user,is_anonymous}' IS DISTINCT FROM 'false'::jsonb
    OR event#>>'{user,app_metadata,provider}' IS DISTINCT FROM 'email' THEN
    RETURN denied;
  END IF;
  requested_email := lower(btrim(event#>>'{user,email}'));
  IF char_length(requested_email) NOT BETWEEN 3 AND 254
    OR requested_email !~ '^[^[:space:]@]+@[^[:space:]@]+$'
    OR requested_email ~ '[[:cntrl:]]' THEN
    RETURN denied;
  END IF;
  IF EXISTS(
    SELECT 1 FROM squiroo_beta.admission
    WHERE email_digest=sha256(convert_to(requested_email,'UTF8'))
      AND valid_until>statement_timestamp()
  ) THEN
    RETURN '{}'::jsonb;
  END IF;
  RETURN denied;
END;
$$;

GRANT USAGE ON SCHEMA public TO supabase_auth_admin;
REVOKE ALL ON FUNCTION public.check_beta_admission(jsonb) FROM PUBLIC,anon,authenticated,service_role,supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.check_beta_admission(jsonb) TO supabase_auth_admin;
COMMIT;
