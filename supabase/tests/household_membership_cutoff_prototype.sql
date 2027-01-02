-- Proof of a proposed transaction marker, not a migration or activation.
-- Only run on the empty disposable stack. All DDL and fixtures roll back.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) OR EXISTS(SELECT 1 FROM auth.users) THEN
    RAISE EXCEPTION 'Isolated empty database required';
  END IF;
END
$guard$;

CREATE SCHEMA squiroo_cutoff_test;
REVOKE ALL ON SCHEMA squiroo_cutoff_test FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA squiroo_cutoff_test TO authenticated;

-- Absent row means legacy; no exposed activation route.
CREATE TABLE squiroo_cutoff_test.strict_households (
  household_id uuid PRIMARY KEY REFERENCES public.households(id) ON DELETE CASCADE
);
CREATE TABLE squiroo_cutoff_test.markers (
  household_id uuid PRIMARY KEY REFERENCES public.households(id) ON DELETE CASCADE,
  transaction_id xid8 NOT NULL,
  actor_id uuid NOT NULL,
  membership_id uuid NOT NULL
);
ALTER TABLE squiroo_cutoff_test.strict_households ENABLE ROW LEVEL SECURITY;
ALTER TABLE squiroo_cutoff_test.markers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON squiroo_cutoff_test.strict_households,squiroo_cutoff_test.markers
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION squiroo_cutoff_test.begin_scope(hid uuid,mid uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM squiroo_mutation.lock_scope(hid,mid,NULL);
  IF EXISTS(SELECT 1 FROM squiroo_cutoff_test.markers WHERE household_id=hid) THEN
    RAISE EXCEPTION 'Unexpected existing marker' USING ERRCODE='42501';
  END IF;
  INSERT INTO squiroo_cutoff_test.markers VALUES(hid,pg_current_xact_id(),auth.uid(),mid);
END;
$$;

CREATE FUNCTION squiroo_cutoff_test.end_scope(hid uuid,mid uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  DELETE FROM squiroo_cutoff_test.markers
    WHERE household_id=hid AND actor_id=auth.uid() AND membership_id=mid
    AND transaction_id=pg_current_xact_id_if_assigned();
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing scope marker' USING ERRCODE='42501'; END IF;
END;
$$;

-- Restrictive policies compose with the existing personal RLS.
-- A stale marker cannot grant access even on the same connection/actor.
CREATE FUNCTION squiroo_cutoff_test.allow_personal(hid uuid,uid uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT NOT EXISTS (SELECT 1 FROM squiroo_cutoff_test.strict_households h WHERE h.household_id=hid)
    OR (uid=auth.uid() AND EXISTS (
      SELECT 1 FROM squiroo_cutoff_test.markers m
      JOIN public.household_members hm ON hm.household_id=m.household_id
        AND hm.user_id=m.actor_id AND hm.membership_id=m.membership_id
      WHERE m.household_id=hid AND m.actor_id=uid
        AND m.transaction_id=pg_current_xact_id_if_assigned()));
$$;
REVOKE ALL ON FUNCTION squiroo_cutoff_test.begin_scope(uuid,uuid),
  squiroo_cutoff_test.end_scope(uuid,uuid),squiroo_cutoff_test.allow_personal(uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION squiroo_cutoff_test.begin_scope(uuid,uuid),
  squiroo_cutoff_test.end_scope(uuid,uuid),squiroo_cutoff_test.allow_personal(uuid,uuid)
  TO authenticated;

CREATE POLICY cutoff_prototype_personal_preferences ON public.notification_preferences
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (squiroo_cutoff_test.allow_personal(household_id,user_id))
  WITH CHECK (squiroo_cutoff_test.allow_personal(household_id,user_id));
CREATE POLICY cutoff_prototype_personal_state ON public.notification_personal_state
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (squiroo_cutoff_test.allow_personal(household_id,user_id))
  WITH CHECK (squiroo_cutoff_test.allow_personal(household_id,user_id));

-- The original public writers in 20270225 were INVOKER, so this
-- experimental RLS marker intercepted their table writes. The later
-- 20270320 notification cutoff intentionally moves the exact writer bodies
-- into fixed private DEFINER functions; these authorize membership directly
-- and are not subject to this test-only policy. Preserve the prototype's
-- original DML and all marker assertions using rollback-only INVOKER copies
-- of those exact verified bodies. Never replace or weaken actual RPCs or
-- policies. The separately executed strict-notification fixture tests those
-- actual functions with the actual dormant strict-homes marker.
DO $historical$
DECLARE target regprocedure; expected_hash text; declaration text; source text;
BEGIN
  FOR target,expected_hash,declaration IN VALUES
    ('squiroo_mutation.write_notification_preferences_scoped(uuid,uuid,integer,integer,integer,boolean,boolean,boolean,boolean,boolean)'::regprocedure,
      '4e69be65d726058dcc6e75705d5e585a850f011d73129ecfc0f661573b9e9a8c',
      $decl$CREATE FUNCTION squiroo_cutoff_test.original_write_preferences(p_household_id uuid,p_membership_id uuid,
  p_expiry_days integer,p_freezer_days integer,p_offer_days integer,p_expiry boolean,p_freezer boolean,p_low boolean,p_restock boolean,p_offer boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp$decl$),
    ('squiroo_mutation.write_notification_state_scoped(uuid,uuid,text,text,timestamptz,timestamptz)'::regprocedure,
      '3251eabf3075a55068bd9c99da3f67340f88615cbd80f1b9c0ebf8d32cb74b05',
      $decl$CREATE FUNCTION squiroo_cutoff_test.original_write_state(p_household_id uuid,p_membership_id uuid,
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
REVOKE ALL ON FUNCTION squiroo_cutoff_test.original_write_preferences(uuid,uuid,integer,integer,integer,boolean,boolean,boolean,boolean,boolean),
  squiroo_cutoff_test.original_write_state(uuid,uuid,text,text,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION squiroo_cutoff_test.original_write_preferences(uuid,uuid,integer,integer,integer,boolean,boolean,boolean,boolean,boolean),
  squiroo_cutoff_test.original_write_state(uuid,uuid,text,text,timestamptz,timestamptz) TO authenticated;

-- Test-only invoker wrapper around the historical scoped business body.
-- No activation, exposed schema, new RPC or grant survives ROLLBACK.
CREATE FUNCTION squiroo_cutoff_test.write_preferences(hid uuid,mid uuid,days integer)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE result boolean;
BEGIN
  PERFORM squiroo_cutoff_test.begin_scope(hid,mid);
  result:=squiroo_cutoff_test.original_write_preferences(hid,mid,days,180,30,true,true,true,true,true);
  PERFORM squiroo_cutoff_test.end_scope(hid,mid);
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION squiroo_cutoff_test.write_preferences(uuid,uuid,integer)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION squiroo_cutoff_test.write_preferences(uuid,uuid,integer) TO authenticated;

DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid(); peer_id uuid:=gen_random_uuid(); legacy_owner uuid:=gen_random_uuid();
  strict_home uuid; legacy_home uuid; invite text; legacy_invite text;
  owner_mid uuid; peer_mid uuid; legacy_mid uuid; new_mid uuid;
  affected integer;
BEGIN
  INSERT INTO auth.users(id,aud,role,email)
    SELECT u,'authenticated','authenticated',u||'@example.invalid' FROM unnest(ARRAY[owner_id,peer_id,legacy_owner]) u;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  strict_home:=public.create_normalized_household('Fictional prototype strict home');
  invite:=public.get_household_invitation(strict_home)->>'code';
  PERFORM set_config('request.jwt.claim.sub',legacy_owner::text,true);
  legacy_home:=public.create_normalized_household('Fictional prototype legacy home');
  legacy_invite:=public.get_household_invitation(legacy_home)->>'code';
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  PERFORM public.join_household(legacy_invite);
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  PERFORM public.join_household(invite);
  RESET ROLE;
  SELECT membership_id INTO owner_mid FROM public.household_members WHERE household_id=strict_home AND user_id=owner_id;
  SELECT membership_id INTO peer_mid FROM public.household_members WHERE household_id=strict_home AND user_id=peer_id;
  SELECT membership_id INTO legacy_mid FROM public.household_members WHERE household_id=legacy_home AND user_id=owner_id;
  INSERT INTO squiroo_cutoff_test.strict_households VALUES(strict_home);

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  -- Prove the role is not the table owner or a bypass role.
  IF current_user<>'authenticated' OR NOT row_security_active('public.notification_preferences'::regclass) THEN
    RAISE EXCEPTION 'RLS test role not enforced';
  END IF;
  IF has_table_privilege('squiroo_cutoff_test.markers','INSERT')
    OR has_table_privilege('squiroo_cutoff_test.strict_households','INSERT') THEN
    RAISE EXCEPTION 'Private authorization state writable';
  END IF;
  INSERT INTO public.notification_preferences(household_id,user_id,expiry_days) VALUES(legacy_home,owner_id,10);
  IF (SELECT expiry_days FROM public.notification_preferences WHERE household_id=legacy_home) IS DISTINCT FROM 10 THEN
    RAISE EXCEPTION 'Legacy read/write regressed';
  END IF;

  -- Client-set context is not a marker. Historical scoped writer alone
  -- also cannot write once this test-only policy is enabled.
  PERFORM set_config('squiroo.membership_id',owner_mid::text,true);
  BEGIN
    INSERT INTO public.notification_preferences(household_id,user_id) VALUES(strict_home,owner_id);
    RAISE EXCEPTION 'Unscoped insert accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM squiroo_cutoff_test.original_write_preferences(strict_home,owner_mid,9,180,30,true,true,true,true,true);
    RAISE EXCEPTION 'Missing marker accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM squiroo_cutoff_test.write_preferences(strict_home,peer_mid,9);
    RAISE EXCEPTION 'Foreign marker accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF NOT squiroo_cutoff_test.write_preferences(strict_home,owner_mid,7) THEN RAISE EXCEPTION 'Scoped write rejected'; END IF;
  IF EXISTS(SELECT 1 FROM public.notification_preferences WHERE household_id=strict_home) THEN
    RAISE EXCEPTION 'Unscoped read accepted after return';
  END IF;
  UPDATE public.notification_preferences SET expiry_days=5 WHERE household_id=strict_home;
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>0 THEN RAISE EXCEPTION 'Unscoped update accepted'; END IF;
  DELETE FROM public.notification_preferences WHERE household_id=strict_home;
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>0 THEN RAISE EXCEPTION 'Unscoped delete accepted'; END IF;

  -- Test scope separation even inside one transaction.
  PERFORM squiroo_cutoff_test.begin_scope(legacy_home,legacy_mid);
  IF EXISTS(SELECT 1 FROM public.notification_preferences WHERE household_id=strict_home) THEN
    RAISE EXCEPTION 'Foreign household marker granted read';
  END IF;
  PERFORM squiroo_cutoff_test.end_scope(legacy_home,legacy_mid);
  PERFORM squiroo_cutoff_test.begin_scope(strict_home,owner_mid);
  IF (SELECT expiry_days FROM public.membership_read_notification_preferences(strict_home,owner_mid)) IS DISTINCT FROM 7 THEN
    RAISE EXCEPTION 'Valid marker read failed';
  END IF;
  PERFORM squiroo_cutoff_test.original_write_state(strict_home,owner_mid,'fictional-notice','read',now(),NULL);
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  IF squiroo_cutoff_test.allow_personal(strict_home,peer_id) THEN RAISE EXCEPTION 'Marker reused by another actor'; END IF;
  BEGIN
    PERFORM squiroo_cutoff_test.original_write_state(strict_home,peer_mid,'fictional-notice','read',now(),NULL);
    RAISE EXCEPTION 'Foreign actor write accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  PERFORM squiroo_cutoff_test.end_scope(strict_home,owner_mid);

  -- Invalid business inputs roll back the subtransaction including marker.
  BEGIN
    PERFORM squiroo_cutoff_test.write_preferences(strict_home,owner_mid,-1);
    RAISE EXCEPTION 'Invalid preference accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  IF squiroo_cutoff_test.allow_personal(strict_home,owner_id) THEN RAISE EXCEPTION 'Marker survived failed call'; END IF;
  IF NOT squiroo_cutoff_test.write_preferences(strict_home,owner_mid,8) THEN RAISE EXCEPTION 'Retry rejected'; END IF;
  RESET ROLE;

  -- Stale marker from another transaction is unusable, even with live
  -- actor/household/instance. Synthetic only, not a real pooled API test.
  IF EXISTS(SELECT 1 FROM squiroo_cutoff_test.markers) THEN RAISE EXCEPTION 'Marker was not released'; END IF;
  INSERT INTO squiroo_cutoff_test.markers VALUES(strict_home,'1'::xid8,owner_id,owner_mid);
  SET LOCAL ROLE authenticated;
  IF squiroo_cutoff_test.allow_personal(strict_home,owner_id) THEN RAISE EXCEPTION 'Prior transaction marker accepted'; END IF;
  RESET ROLE;
  DELETE FROM squiroo_cutoff_test.markers;

  -- Retirement/rejoin does not authorize an old instance or old state.
  DELETE FROM public.household_members WHERE household_id=strict_home AND user_id=peer_id;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  PERFORM public.join_household(invite);
  RESET ROLE;
  SELECT membership_id INTO new_mid FROM public.household_members WHERE household_id=strict_home AND user_id=peer_id;
  IF new_mid IS NULL OR new_mid=peer_mid THEN RAISE EXCEPTION 'Membership reused'; END IF;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM squiroo_cutoff_test.write_preferences(strict_home,peer_mid,9);
    RAISE EXCEPTION 'Retired instance marker accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF NOT squiroo_cutoff_test.write_preferences(strict_home,new_mid,4) THEN RAISE EXCEPTION 'Current member write failed'; END IF;
  RESET ROLE;
  IF EXISTS(SELECT 1 FROM squiroo_cutoff_test.markers) THEN RAISE EXCEPTION 'Final marker leak'; END IF;
  IF (SELECT expiry_days FROM public.notification_preferences WHERE household_id=strict_home AND user_id=owner_id) IS DISTINCT FROM 8
    OR (SELECT status FROM public.notification_personal_state WHERE household_id=strict_home AND user_id=owner_id) IS DISTINCT FROM 'read' THEN
    RAISE EXCEPTION 'Strict member state was corrupted';
  END IF;
END
$test$;
ROLLBACK;
SELECT 'PASS: rollback-only membership cutoff marker prototype';
