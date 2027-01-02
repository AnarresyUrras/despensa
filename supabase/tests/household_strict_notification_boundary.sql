-- Only empty disposable stacks; fictional records roll back.
BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); peer uuid:=gen_random_uuid(); other_owner uuid:=gen_random_uuid(); h uuid; other uuid; mid uuid; omid uuid; pmid uuid; new_mid uuid;
  invite text; other_invite text; affected bigint; current_pref jsonb; current_state jsonb; parent text;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) OR EXISTS(SELECT 1 FROM auth.users)
    OR EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes) OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes) THEN
    RAISE EXCEPTION 'Empty disposable stack required'; END IF;
  INSERT INTO auth.users(id,aud,role,email) VALUES(actor,'authenticated','authenticated',actor||'@example.invalid'),
    (peer,'authenticated','authenticated',peer||'@example.invalid'),
    (other_owner,'authenticated','authenticated',other_owner||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  SET LOCAL ROLE authenticated;
  h:=public.create_normalized_household('Fictional strict notifications');
  invite:=public.get_household_invitation(h)->>'code';
  PERFORM set_config('request.jwt.claim.sub',other_owner::text,true);
  other:=public.create_normalized_household('Fictional unmarked notifications');
  other_invite:=public.get_household_invitation(other)->>'code';
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM public.join_household(other_invite);
  PERFORM set_config('request.jwt.claim.sub',peer::text,true);
  PERFORM public.join_household(invite);
  RESET ROLE;
  SELECT membership_id INTO STRICT mid FROM public.household_members WHERE household_id=h AND user_id=actor;
  SELECT membership_id INTO STRICT omid FROM public.household_members WHERE household_id=other AND user_id=actor;
  SELECT membership_id INTO STRICT pmid FROM public.household_members WHERE household_id=h AND user_id=peer;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.notification_preferences(household_id,user_id,expiry_days) VALUES(h,actor,7),(other,actor,8);
  INSERT INTO public.notification_personal_state(household_id,user_id,notification_key,status) VALUES(h,actor,'legacy','read'),(other,actor,'unmarked','read');
  RESET ROLE;
  INSERT INTO squiroo_mutation.strict_stock_homes VALUES(h);
  SET LOCAL ROLE authenticated;
  BEGIN INSERT INTO public.notification_personal_state(household_id,user_id,notification_key,status) VALUES(h,actor,'direct new','read');
    RAISE EXCEPTION 'Direct strict insert accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN INSERT INTO public.notification_preferences(household_id,user_id,expiry_days) VALUES(h,actor,15)
    ON CONFLICT(household_id,user_id) DO UPDATE SET expiry_days=excluded.expiry_days;
    RAISE EXCEPTION 'Direct strict preference upsert accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE public.notification_preferences SET expiry_days=12 WHERE household_id=h AND user_id=actor;
  GET DIAGNOSTICS affected=ROW_COUNT; IF affected<>0 THEN RAISE EXCEPTION 'Direct strict preference UPDATE accepted'; END IF;
  DELETE FROM public.notification_preferences WHERE household_id=h AND user_id=actor;
  GET DIAGNOSTICS affected=ROW_COUNT; IF affected<>0 THEN RAISE EXCEPTION 'Direct strict preference DELETE accepted'; END IF;
  UPDATE public.notification_personal_state SET status='dismissed' WHERE household_id=h AND user_id=actor;
  GET DIAGNOSTICS affected=ROW_COUNT; IF affected<>0 THEN RAISE EXCEPTION 'Direct strict state UPDATE accepted'; END IF;
  DELETE FROM public.notification_personal_state WHERE household_id=h AND user_id=actor;
  GET DIAGNOSTICS affected=ROW_COUNT; IF affected<>0 THEN RAISE EXCEPTION 'Direct strict state DELETE accepted'; END IF;
  -- A legacy permitted row cannot be reassigned to strict household, and
  -- a strict row cannot escape into a legacy household.
  BEGIN UPDATE public.notification_personal_state SET household_id=h WHERE household_id=other AND user_id=actor AND notification_key='unmarked';
    RAISE EXCEPTION 'Reassignment into strict household accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE public.notification_personal_state SET household_id=other WHERE household_id=h AND user_id=actor AND notification_key='legacy';
  GET DIAGNOSTICS affected=ROW_COUNT; IF affected<>0 THEN RAISE EXCEPTION 'Strict row moved to unmarked household'; END IF;
  IF (SELECT expiry_days FROM public.notification_preferences WHERE household_id=h AND user_id=actor) IS DISTINCT FROM 7
    OR (SELECT status FROM public.notification_personal_state WHERE household_id=h AND user_id=actor AND notification_key='legacy') IS DISTINCT FROM 'read' THEN
    RAISE EXCEPTION 'Strict direct reads or old data were changed'; END IF;
  BEGIN PERFORM public.membership_write_notification_preferences(h,omid,12,180,30,true,true,true,true,true);
    RAISE EXCEPTION 'Wrong member instance accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM public.membership_write_notification_preferences(h,mid,9,180,30,false,true,true,true,true);
  PERFORM public.membership_write_notification_state(h,mid,'legacy','dismissed',now(),NULL);
  PERFORM public.membership_write_notification_state(h,mid,'typed','snoozed',now(),now()+interval '1 day');
  SELECT to_jsonb(p) INTO STRICT current_pref FROM public.membership_read_notification_preferences(h,mid) p;
  SELECT to_jsonb(s) INTO STRICT current_state FROM public.membership_read_notification_states(h,mid,NULL) s WHERE s.notification_key='legacy';
  IF current_pref->'expiry_days' IS DISTINCT FROM '9'::jsonb OR current_state->>'status' IS DISTINCT FROM 'dismissed' THEN RAISE EXCEPTION 'Typed write failed'; END IF;
  BEGIN PERFORM public.membership_write_notification_preferences(h,mid,1000,180,30,true,true,true,true,true);
    RAISE EXCEPTION 'Typed write bypassed table CHECK'; EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN PERFORM public.membership_write_notification_state(h,mid,'legacy','snoozed',now(),NULL);
    RAISE EXCEPTION 'Typed state bypassed CHECK'; EXCEPTION WHEN check_violation THEN NULL; END;
  IF (SELECT expiry_days FROM public.notification_preferences WHERE household_id=h AND user_id=actor) IS DISTINCT FROM 9
    OR (SELECT status FROM public.notification_personal_state WHERE household_id=h AND user_id=actor AND notification_key='legacy') IS DISTINCT FROM 'dismissed' THEN
    RAISE EXCEPTION 'Invalid write changed existing data'; END IF;
  -- Unmarked household still supports the original direct writes.
  UPDATE public.notification_preferences SET expiry_days=11 WHERE household_id=other AND user_id=actor;
  GET DIAGNOSTICS affected=ROW_COUNT; IF affected<>1 THEN RAISE EXCEPTION 'Unmarked direct write broken'; END IF;
  DELETE FROM public.notification_personal_state WHERE household_id=other AND user_id=actor AND notification_key='unmarked';
  GET DIAGNOSTICS affected=ROW_COUNT; IF affected<>1 THEN RAISE EXCEPTION 'Unmarked delete broken'; END IF;
  PERFORM set_config('request.jwt.claim.sub',peer::text,true);
  IF EXISTS(SELECT 1 FROM public.notification_preferences WHERE household_id=h) THEN RAISE EXCEPTION 'Peer read owner preferences'; END IF;
  PERFORM public.membership_write_notification_preferences(h,pmid,3,180,30,true,true,true,true,true);
  PERFORM public.membership_write_notification_state(h,pmid,'legacy','read',now(),NULL);
  RESET ROLE;
  -- Synthetic membership cascade only in rolled-back empty fixtures.
  DELETE FROM public.household_members WHERE household_id=h AND user_id=peer;
  IF EXISTS(SELECT 1 FROM public.notification_preferences WHERE household_id=h AND user_id=peer)
     OR EXISTS(SELECT 1 FROM public.notification_personal_state WHERE household_id=h AND user_id=peer) THEN
    RAISE EXCEPTION 'Membership cascade broken'; END IF;
  SET LOCAL ROLE authenticated;
  PERFORM public.join_household(invite);
  RESET ROLE;
  SELECT membership_id INTO STRICT new_mid FROM public.household_members WHERE household_id=h AND user_id=peer;
  IF new_mid=pmid THEN RAISE EXCEPTION 'Membership reused'; END IF;
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.membership_write_notification_state(h,pmid,'legacy','read',now(),NULL);
    RAISE EXCEPTION 'Old membership accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN INSERT INTO public.notification_personal_state(household_id,user_id,notification_key,status) VALUES(h,peer,'legacy','read');
    RAISE EXCEPTION 'Readmitted member direct state accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM public.membership_write_notification_state(h,new_mid,'new state','read',now(),NULL);
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  IF (SELECT expiry_days FROM public.notification_preferences WHERE household_id=h AND user_id=actor) IS DISTINCT FROM 9
    OR (SELECT count(*) FROM public.notification_personal_state WHERE household_id=h AND user_id=actor)<>2 THEN
    RAISE EXCEPTION 'Readmission altered owner personal data'; END IF;
  RESET ROLE;
END $test$;
ROLLBACK;
SELECT 'PASS: strict notification direct writes/row reassignment denied, typed state and checks, unmarked compatibility, membership cascade';
