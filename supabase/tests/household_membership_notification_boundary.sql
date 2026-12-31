-- Only freshly created fictional households and users; rollback everything.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid(); peer_id uuid:=gen_random_uuid();
  home uuid; invite text; owner_instance uuid; old_instance uuid; new_instance uuid;
  f record;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) THEN RAISE EXCEPTION 'Isolated empty database required'; END IF;
  FOR f IN SELECT p.oid,p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname LIKE 'membership_%notification%'
  LOOP
    IF f.prosecdef OR has_function_privilege('anon',f.oid,'EXECUTE')
      OR has_function_privilege('service_role',f.oid,'EXECUTE')
      OR NOT has_function_privilege('authenticated',f.oid,'EXECUTE') THEN RAISE EXCEPTION 'Invalid notification ACL'; END IF;
  END LOOP;
  INSERT INTO auth.users(id,aud,role,email)
    SELECT u,'authenticated','authenticated',u||'@example.invalid' FROM unnest(ARRAY[owner_id,peer_id]) u;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  home:=public.create_normalized_household('Fictional notification boundary home');
  invite:=public.get_household_invitation(home)->>'code';
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  PERFORM public.join_household(invite);
  RESET ROLE;
  SELECT membership_id INTO owner_instance FROM public.household_members WHERE household_id=home AND user_id=owner_id;
  SELECT membership_id INTO old_instance FROM public.household_members WHERE household_id=home AND user_id=peer_id;
  SET LOCAL ROLE authenticated;
  IF NOT public.membership_write_notification_preferences(home,old_instance,7,180,30,false,true,true,true,true)
    OR NOT public.membership_write_notification_state(home,old_instance,'fictional-notice','snoozed',now(),now()+interval '1 day') THEN
    RAISE EXCEPTION 'Valid personal write failed';
  END IF;
  IF (SELECT expiry_days FROM public.membership_read_notification_preferences(home,old_instance)) IS DISTINCT FROM 7
    OR (SELECT status FROM public.membership_read_notification_states(home,old_instance,NULL)) IS DISTINCT FROM 'snoozed'
    OR EXISTS(SELECT 1 FROM public.membership_read_notification_states(home,old_instance,'fictional-notice')) THEN RAISE EXCEPTION 'Personal read or cursor failed'; END IF;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  IF EXISTS(SELECT 1 FROM public.membership_read_notification_preferences(home,owner_instance))
    OR EXISTS(SELECT 1 FROM public.membership_read_notification_states(home,owner_instance,NULL)) THEN RAISE EXCEPTION 'Peer data visible'; END IF;
  PERFORM public.membership_write_notification_preferences(home,owner_instance,2,180,30,true,true,true,true,true);
  RESET ROLE;
  DELETE FROM public.household_members WHERE household_id=home AND user_id=peer_id;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  PERFORM public.join_household(invite);
  RESET ROLE;
  SELECT membership_id INTO new_instance FROM public.household_members WHERE household_id=home AND user_id=peer_id;
  IF new_instance IS NULL OR new_instance=old_instance THEN RAISE EXCEPTION 'Rejoin reused instance'; END IF;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.membership_read_notification_preferences(home,old_instance);
    RAISE EXCEPTION 'Retired read accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.membership_read_notification_states(home,old_instance,NULL);
    RAISE EXCEPTION 'Retired read accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.membership_write_notification_preferences(home,old_instance,9,180,30,true,true,true,true,true);
    RAISE EXCEPTION 'Retired preference write accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.membership_write_notification_state(home,old_instance,'fictional-notice','read',now(),NULL);
    RAISE EXCEPTION 'Retired state write accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF EXISTS(SELECT 1 FROM public.membership_read_notification_preferences(home,new_instance))
    OR EXISTS(SELECT 1 FROM public.membership_read_notification_states(home,new_instance,NULL)) THEN RAISE EXCEPTION 'Retired preferences or state survived'; END IF;
  PERFORM public.membership_write_notification_state(home,new_instance,'fictional-notice','read',now(),NULL);
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  IF (SELECT expiry_days FROM public.membership_read_notification_preferences(home,owner_instance)) IS DISTINCT FROM 2
    OR EXISTS(SELECT 1 FROM public.membership_read_notification_states(home,owner_instance,NULL)) THEN RAISE EXCEPTION 'Peer state changed owner data'; END IF;
  RESET ROLE;
END
$test$;
ROLLBACK;
SELECT 'PASS: notification membership boundary';
