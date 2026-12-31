-- Only synthetic fixtures; all writes, including the former-owner deletion
-- used to check the existing foreign key, are rolled back.
BEGIN;
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  peer_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  home uuid;
  other_home uuid;
  owner_instance uuid;
  peer_instance uuid;
  outsider_instance uuid;
  initial_revision uuid;
  next_revision uuid;
  invite_revision uuid;
  invite_code text;
  snapshot jsonb;
  saved_data jsonb;
BEGIN
  INSERT INTO auth.users(id,aud,role,email)
    SELECT u,'authenticated','authenticated',u||'@example.invalid'
    FROM unnest(ARRAY[owner_id,peer_id,outsider_id]) u;
  IF has_function_privilege('anon','public.transfer_household_ownership(uuid,uuid,uuid)','EXECUTE')
    OR has_function_privilege('service_role','public.transfer_household_ownership(uuid,uuid,uuid)','EXECUTE')
    OR has_function_privilege('anon','public.get_household_membership(uuid)','EXECUTE')
    OR has_table_privilege('authenticated','public.household_members','UPDATE')
    OR has_table_privilege('authenticated','public.households','UPDATE') THEN
    RAISE EXCEPTION 'Unexpected membership administration privileges';
  END IF;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  home := public.create_household('Fictional transfer home');
  UPDATE public.household_data SET data='{"fixture":"preserve shared data"}'::jsonb WHERE household_id=home;
  SELECT data INTO saved_data FROM public.household_data WHERE household_id=home;
  snapshot := public.get_household_invitation(home);
  invite_code := snapshot->>'code';
  invite_revision := (snapshot->>'revision')::uuid;
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  IF public.join_household(invite_code) IS DISTINCT FROM home THEN RAISE EXCEPTION 'Peer join failed'; END IF;
  SELECT membership_id INTO peer_instance FROM public.household_members WHERE household_id=home AND user_id=peer_id;
  PERFORM public.join_household(invite_code);
  IF (SELECT membership_id FROM public.household_members WHERE household_id=home AND user_id=peer_id) IS DISTINCT FROM peer_instance THEN
    RAISE EXCEPTION 'Rejoining an active membership changed its instance';
  END IF;

  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SELECT membership_id INTO owner_instance FROM public.household_members WHERE household_id=home AND user_id=owner_id;
  snapshot := public.get_household_membership(home);
  initial_revision := (snapshot->>'revision')::uuid;
  IF jsonb_array_length(snapshot->'members')<>2 OR
    NOT (snapshot->'members' @> jsonb_build_array(jsonb_build_object('id',owner_instance,'role','owner','self',true))) OR
    NOT (snapshot->'members' @> jsonb_build_array(jsonb_build_object('id',peer_instance,'role','member','self',false))) OR
    EXISTS(SELECT 1 FROM jsonb_array_elements(snapshot->'members') member
           WHERE (SELECT count(*) FROM jsonb_object_keys(member))<>3) THEN
    RAISE EXCEPTION 'Invalid member snapshot or unexpected identity disclosure';
  END IF;

  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  other_home := public.create_household('Fictional outsider home');
  SELECT membership_id INTO outsider_instance FROM public.household_members WHERE household_id=other_home AND user_id=outsider_id;
  IF public.get_household_membership(home) IS NOT NULL THEN RAISE EXCEPTION 'Outsider received member list'; END IF;
  BEGIN
    PERFORM public.transfer_household_ownership(home,initial_revision,peer_instance);
    RAISE EXCEPTION 'Outsider transferred household ownership';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  BEGIN
    PERFORM public.transfer_household_ownership(home,initial_revision,peer_instance);
    RAISE EXCEPTION 'Member transferred household ownership';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  BEGIN
    PERFORM public.transfer_household_ownership(home,initial_revision,outsider_instance);
    RAISE EXCEPTION 'Cross-household recipient accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.transfer_household_ownership(home,initial_revision,owner_instance);
    RAISE EXCEPTION 'Self-transfer accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.transfer_household_ownership(home,gen_random_uuid(),peer_instance);
    RAISE EXCEPTION 'Stale ownership revision accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;

  snapshot := public.transfer_household_ownership(home,initial_revision,peer_instance);
  next_revision := (snapshot->>'revision')::uuid;
  IF next_revision IS NULL OR next_revision=initial_revision OR
     NOT (snapshot->'members' @> jsonb_build_array(jsonb_build_object('id',owner_instance,'role','member','self',true))) OR
     NOT (snapshot->'members' @> jsonb_build_array(jsonb_build_object('id',peer_instance,'role','owner','self',false))) THEN
    RAISE EXCEPTION 'Transfer did not preserve member instances and update roles';
  END IF;
  BEGIN
    PERFORM public.change_household_invitation(home,invite_revision,false);
    RAISE EXCEPTION 'Former owner still administers invitations';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.transfer_household_ownership(home,next_revision,peer_instance);
    RAISE EXCEPTION 'Former owner still administers transfer';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF (SELECT data FROM public.household_data WHERE household_id=home) IS DISTINCT FROM saved_data THEN
    RAISE EXCEPTION 'Former member lost shared data';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  IF (SELECT created_by FROM public.households WHERE id=home) IS DISTINCT FROM peer_id
    OR (SELECT data FROM public.household_data WHERE household_id=home) IS DISTINCT FROM saved_data
    OR public.get_household_invitation(home)->>'role'<>'owner'
    OR public.get_household_invitation(home)->>'code' IS DISTINCT FROM invite_code
    OR (public.get_household_invitation(home)->>'revision')::uuid=invite_revision THEN
    RAISE EXCEPTION 'Ownership reference, shared data or invitation changed incorrectly';
  END IF;
  BEGIN
    PERFORM public.transfer_household_ownership(home,initial_revision,owner_instance);
    RAISE EXCEPTION 'Stale owner snapshot accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;

  RESET ROLE;
  BEGIN
    UPDATE public.household_members SET membership_id=gen_random_uuid() WHERE household_id=home AND user_id=peer_id;
    RAISE EXCEPTION 'Membership identity changed';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE public.household_members SET role='owner' WHERE household_id=home AND user_id=owner_id;
    RAISE EXCEPTION 'More than one owner accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;

  -- A synthetic account deletion checks the historical created_by FK only.
  -- No account deletion/removal capability is added to the application.
  DELETE FROM auth.users WHERE id=owner_id;
  IF NOT EXISTS(SELECT 1 FROM public.households WHERE id=home AND created_by=peer_id)
    OR NOT EXISTS(SELECT 1 FROM public.household_members WHERE household_id=home AND membership_id=peer_instance AND role='owner')
    OR (SELECT data FROM public.household_data WHERE household_id=home) IS DISTINCT FROM saved_data THEN
    RAISE EXCEPTION 'Former account cleanup destroyed the shared household';
  END IF;
END;
$test$;
ROLLBACK;

SELECT 'PASS: household ownership transfer and rollback';
