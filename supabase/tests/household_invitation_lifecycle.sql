-- Only synthetic fixtures; the transaction always rolls back.
BEGIN;
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  peer_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  home uuid;
  other_home uuid;
  original_code text;
  replacement_code text;
  final_code text;
  original_revision uuid;
  replacement_revision uuid;
  revoked_revision uuid;
  result jsonb;
BEGIN
  INSERT INTO auth.users(id,aud,role,email)
    SELECT u,'authenticated','authenticated',u||'@example.invalid'
    FROM unnest(ARRAY[owner_id,peer_id,outsider_id,other_id]) u;
  IF has_function_privilege('anon','public.change_household_invitation(uuid,uuid,boolean)','EXECUTE')
    OR has_function_privilege('service_role','public.change_household_invitation(uuid,uuid,boolean)','EXECUTE')
    OR has_function_privilege('anon','public.get_household_invitation(uuid)','EXECUTE')
    OR has_table_privilege('authenticated','public.household_issued_invites','SELECT') THEN
    RAISE EXCEPTION 'Unexpected invitation permissions';
  END IF;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  home := public.create_household('Fictional invitation owner');
  result := public.get_household_invitation(home);
  original_code := result->>'code';
  original_revision := (result->>'revision')::uuid;
  IF original_code IS NULL OR length(original_code)<>32 OR
     public.get_household_invitation(home)->>'role'<>'owner' THEN
    RAISE EXCEPTION 'Missing initial owner invitation';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  IF public.join_household(lower(original_code)) IS DISTINCT FROM home THEN
    RAISE EXCEPTION 'Initial invitation failed';
  END IF;
  IF public.get_household_invitation(home)->>'role'<>'member' THEN
    RAISE EXCEPTION 'Joined member role unavailable';
  END IF;
  BEGIN
    PERFORM public.change_household_invitation(home,original_revision,true);
    RAISE EXCEPTION 'Member changed invitation';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  PERFORM set_config('request.jwt.claim.sub',other_id::text,true);
  other_home := public.create_household('Fictional isolated home');
  IF public.get_household_invitation(home) IS NOT NULL THEN
    RAISE EXCEPTION 'Outsider received invitation';
  END IF;
  BEGIN
    PERFORM public.change_household_invitation(home,original_revision,false);
    RAISE EXCEPTION 'Outsider changed invitation';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  result := public.change_household_invitation(home,original_revision,true);
  replacement_code := result->>'code';
  replacement_revision := (result->>'revision')::uuid;
  IF replacement_code IS NULL OR replacement_code=original_code THEN
    RAISE EXCEPTION 'Rotation did not issue a new code';
  END IF;
  BEGIN
    PERFORM public.change_household_invitation(home,original_revision,false);
    RAISE EXCEPTION 'Stale invitation mutation succeeded';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;

  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  BEGIN
    PERFORM public.join_household(original_code);
    RAISE EXCEPTION 'Obsolete invitation admitted outsider';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM<>'Código de invitación no válido' THEN RAISE; END IF;
  END;
  IF public.get_household_invitation(home) IS NOT NULL OR EXISTS(
    SELECT 1 FROM public.household_members WHERE household_id=home AND user_id=outsider_id
  ) THEN RAISE EXCEPTION 'Obsolete invite created membership'; END IF;

  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  result := public.change_household_invitation(home,replacement_revision,false);
  revoked_revision := (result->>'revision')::uuid;
  IF (result->'code') IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'Revocation failed';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  BEGIN
    PERFORM public.join_household(lower(replacement_code));
    RAISE EXCEPTION 'Disabled invitation admitted outsider';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM<>'Código de invitación no válido' THEN RAISE; END IF;
  END;
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  IF public.get_household_invitation(home) IS DISTINCT FROM jsonb_build_object('role','member','code',NULL,'revision',revoked_revision)
    OR NOT public.is_household_member(home) THEN
    RAISE EXCEPTION 'Revocation altered existing membership';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  final_code := public.change_household_invitation(home,revoked_revision,true)->>'code';
  IF final_code IS NULL OR final_code=original_code OR final_code=replacement_code THEN
    RAISE EXCEPTION 'Reactivation reused a code';
  END IF;
  result := public.get_household_invitation(home);
  result := public.change_household_invitation(home,(result->>'revision')::uuid,false);
  BEGIN
    PERFORM public.change_household_invitation(home,revoked_revision,true);
    RAISE EXCEPTION 'Stale disabled snapshot admitted mutation';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  final_code := public.change_household_invitation(home,(result->>'revision')::uuid,true)->>'code';
  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  IF public.join_household(lower(final_code)) IS DISTINCT FROM home THEN
    RAISE EXCEPTION 'New invitation failed';
  END IF;
  RESET ROLE;

  -- Internal uniqueness also guards an accidental administrative reuse.
  BEGIN
    UPDATE public.households SET join_code=original_code WHERE id=other_home;
    RAISE EXCEPTION 'Retired invitation reissued';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  IF (SELECT count(*) FROM public.household_members WHERE household_id=home)<>3
    OR (SELECT count(*) FROM public.household_issued_invites WHERE household_id=home)<>4 THEN
    RAISE EXCEPTION 'Unexpected membership or invitation history';
  END IF;
  RAISE NOTICE 'PASS: owner-only invite rotation, revocation, stale changes, isolation and reactivation';
END;
$test$;
ROLLBACK;

SELECT 'PASS: household invitation lifecycle and rollback';
