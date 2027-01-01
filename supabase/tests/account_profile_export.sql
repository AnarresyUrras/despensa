-- Synthetic own-account-only data and live-session checks, rolled back.
-- The installed function is deliberately NOT executable by any API role.
BEGIN;
DO $fixture$
DECLARE
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); anon_id uuid:=gen_random_uuid();
  fresh uuid:=gen_random_uuid(); old_sid uuid:=gen_random_uuid(); foreign_sid uuid:=gen_random_uuid();
  expired uuid:=gen_random_uuid(); future_sid uuid:=gen_random_uuid(); anon_sid uuid:=gen_random_uuid();
  addr text:='account-owner-'||gen_random_uuid()||'@example.invalid';
  foreign_addr text:='other-account-'||gen_random_uuid()||'@example.invalid';
  result jsonb;
  sid text;
BEGIN
  IF has_function_privilege('authenticated','public.export_own_account_profile()','EXECUTE')
    OR has_function_privilege('anon','public.export_own_account_profile()','EXECUTE')
    OR has_function_privilege('service_role','public.export_own_account_profile()','EXECUTE')
    OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='public.export_own_account_profile()'::regprocedure
      AND prosecdef AND pronargs=0 AND provolatile='s') THEN
    RAISE EXCEPTION 'Profile export dormant security contract not enforced';
  END IF;
  INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at,is_anonymous,raw_user_meta_data)
  VALUES(a,'authenticated','authenticated',addr,now(),now(),now(),false,'{"privateMarker":"NEVER_EXPORT"}'),
    (b,'authenticated','authenticated',foreign_addr,now(),now(),now(),false,'{}'),
    (anon_id,'authenticated','authenticated',NULL,NULL,now(),now(),true,'{}');
  INSERT INTO auth.sessions(id,user_id,created_at,not_after) VALUES
    (fresh,a,now()-interval '1 minute',NULL),(old_sid,a,now()-interval '16 minutes',NULL),
    (foreign_sid,b,now()-interval '1 minute',NULL),(expired,a,now()-interval '1 minute',now()-interval '1 second'),
    (future_sid,a,now()+interval '1 minute',NULL),(anon_sid,anon_id,now()-interval '1 minute',NULL);
  PERFORM set_config('request.jwt.claim.sub',a::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','session_id',fresh)::text,true);
  result:=public.export_own_account_profile();
  IF result-'schemaVersion'-'scope'-'generatedAt'-'account'-'omissions'<>'{}'::jsonb
    OR NOT (result ?& ARRAY['schemaVersion','scope','generatedAt','account','omissions'])
    OR (result->>'schemaVersion')::int<>1 OR result->>'scope'<>'own_account_profile'
    OR (result->'account') - ARRAY['userId','email','emailConfirmedAt','createdAt','updatedAt'] <> '{}'::jsonb
    OR NOT ((result->'account') ?& ARRAY['userId','email','emailConfirmedAt','createdAt','updatedAt'])
    OR result#>>'{account,userId}' IS DISTINCT FROM a::text
    OR result#>>'{account,email}' IS DISTINCT FROM addr
    OR result#>>'{account,emailConfirmedAt}' IS NULL
    OR result::text LIKE '%'||foreign_addr||'%' OR result::text LIKE '%NEVER_EXPORT%'
    OR result->'omissions' IS DISTINCT FROM '["household_data","personal_household_preferences","attachments","browser_data","provider_support_logs","credentials_and_security_secrets"]'::jsonb THEN
    RAISE EXCEPTION 'Profile scope or content not minimized';
  END IF;

  -- Old, other-account, expired, future, unknown, missing and malformed session
  -- claims all fail closed; no caller-supplied user argument exists.
  FOREACH sid IN ARRAY ARRAY[old_sid::text,foreign_sid::text,expired::text,future_sid::text,gen_random_uuid()::text,NULL,'bad'] LOOP
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','session_id',sid)::text,true);
    BEGIN
      PERFORM public.export_own_account_profile();
      RAISE EXCEPTION 'Unexpected session authorization';
    EXCEPTION WHEN SQLSTATE 'PT401' THEN NULL;
    END;
  END LOOP;
  PERFORM set_config('request.jwt.claim.sub',anon_id::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',anon_id,'role','authenticated','session_id',anon_sid)::text,true);
  BEGIN
    PERFORM public.export_own_account_profile();
    RAISE EXCEPTION 'Anonymous account accepted';
  EXCEPTION WHEN SQLSTATE 'PT401' THEN NULL;
  END;
  PERFORM set_config('request.jwt.claim.sub',a::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','service_role','session_id',fresh)::text,true);
  BEGIN
    PERFORM public.export_own_account_profile();
    RAISE EXCEPTION 'Non-authenticated role accepted';
  EXCEPTION WHEN SQLSTATE 'PT401' THEN NULL;
  END;
  DELETE FROM auth.sessions WHERE id=fresh;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','session_id',fresh)::text,true);
  BEGIN
    PERFORM public.export_own_account_profile();
    RAISE EXCEPTION 'Revoked session accepted';
  EXCEPTION WHEN SQLSTATE 'PT401' THEN NULL;
  END;
END;
$fixture$;
ROLLBACK;
SELECT 'PASS: dormant own account profile allowlist and current recent sessions';
