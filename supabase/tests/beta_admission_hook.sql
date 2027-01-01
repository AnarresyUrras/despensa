-- Synthetic email digests and hook events only. No Auth users are created.
-- The local stack's migration role cannot SET ROLE supabase_auth_admin.
-- Assert its actual grants, RLS policy and invoker mode, then exercise pure
-- hook decisions as the migration role. The separate mandatory focused Auth
-- workflow invokes the same hook as the real Supabase Auth service, proving
-- its actual restricted access and never granting migration-role membership.
BEGIN;
DO $test$
DECLARE
  valid_email text := 'fictional-'||gen_random_uuid()||'@example.invalid';
  expired_email text := 'expired-'||gen_random_uuid()||'@example.invalid';
  allowed_event jsonb;
  denied_event jsonb;
  denial constant jsonb := '{"error":{"http_code":403,"message":"Registration is currently by invitation."}}';
  api_role text;
BEGIN
  INSERT INTO squiroo_beta.admission(email_digest,valid_until)
    VALUES(sha256(convert_to(valid_email,'UTF8')),statement_timestamp()+interval '7 days');
  INSERT INTO squiroo_beta.admission(email_digest,created_at,valid_until)
    VALUES(sha256(convert_to(expired_email,'UTF8')),statement_timestamp()-interval '2 days',statement_timestamp()-interval '1 day');
  allowed_event := jsonb_build_object('metadata',jsonb_build_object('name','before-user-created'),
    'user',jsonb_build_object('email',valid_email,'is_anonymous',false,
      'app_metadata',jsonb_build_object('provider','email'),'user_metadata','{}'::jsonb));
  denied_event := jsonb_set(allowed_event,'{user,email}',to_jsonb('uninvited@example.invalid'::text));
  FOREACH api_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_function_privilege(api_role,'public.check_beta_admission(jsonb)','EXECUTE')
      OR has_schema_privilege(api_role,'squiroo_beta','USAGE')
      OR has_table_privilege(api_role,'squiroo_beta.admission','SELECT') THEN
      RAISE EXCEPTION 'Unexpected beta admission API privilege';
    END IF;
  END LOOP;
  IF NOT has_function_privilege('supabase_auth_admin','public.check_beta_admission(jsonb)','EXECUTE')
    OR NOT has_table_privilege('supabase_auth_admin','squiroo_beta.admission','SELECT')
    OR has_table_privilege('supabase_auth_admin','squiroo_beta.admission','INSERT')
    OR has_table_privilege('supabase_auth_admin','squiroo_beta.admission','UPDATE')
    OR has_table_privilege('supabase_auth_admin','squiroo_beta.admission','DELETE') THEN
    RAISE EXCEPTION 'Unexpected Auth role permissions';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='squiroo_beta' AND c.relname='admission' AND c.relrowsecurity)
    OR NOT EXISTS(SELECT 1 FROM pg_policies
      WHERE schemaname='squiroo_beta' AND tablename='admission'
        AND cmd='SELECT' AND roles=ARRAY['supabase_auth_admin']::name[])
    OR EXISTS(SELECT 1 FROM pg_proc WHERE oid='public.check_beta_admission(jsonb)'::regprocedure AND prosecdef) THEN
    RAISE EXCEPTION 'Beta hook security contract not enforced';
  END IF;
  IF public.check_beta_admission(allowed_event) IS DISTINCT FROM '{}'::jsonb
    OR public.check_beta_admission(jsonb_set(allowed_event,'{user,email}',to_jsonb(upper(valid_email)))) IS DISTINCT FROM '{}'::jsonb THEN
    RAISE EXCEPTION 'Invited email rejected';
  END IF;
  IF public.check_beta_admission(denied_event) IS DISTINCT FROM denial
    OR public.check_beta_admission(jsonb_set(allowed_event,'{user,email}',to_jsonb(expired_email))) IS DISTINCT FROM denial
    OR public.check_beta_admission(jsonb_set(denied_event,'{user,user_metadata}',jsonb_build_object('email',valid_email,'invited',true))) IS DISTINCT FROM denial
    OR public.check_beta_admission(jsonb_set(allowed_event,'{user,is_anonymous}','true'::jsonb)) IS DISTINCT FROM denial
    OR public.check_beta_admission(jsonb_set(allowed_event,'{user,app_metadata,provider}','"oauth"'::jsonb)) IS DISTINCT FROM denial
    OR public.check_beta_admission(allowed_event #- '{user,is_anonymous}') IS DISTINCT FROM denial
    OR public.check_beta_admission(allowed_event #- '{metadata,name}') IS DISTINCT FROM denial
    OR public.check_beta_admission(allowed_event #- '{user,email}') IS DISTINCT FROM denial
    OR public.check_beta_admission('{}'::jsonb) IS DISTINCT FROM denial
    OR public.check_beta_admission(NULL) IS DISTINCT FROM denial THEN
    RAISE EXCEPTION 'Unapproved admission accepted';
  END IF;

  DELETE FROM squiroo_beta.admission WHERE email_digest=sha256(convert_to(valid_email,'UTF8'));
  IF public.check_beta_admission(allowed_event) IS DISTINCT FROM denial THEN
    RAISE EXCEPTION 'Revoked admission remained active';
  END IF;
  RAISE NOTICE 'PASS: beta admission exact email, expiration, revocation, provider, anonymous and role boundaries';
END;
$test$;
ROLLBACK;

SELECT 'PASS: beta admission and rollback';
