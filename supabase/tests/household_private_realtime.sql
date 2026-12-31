-- Test only synthetic membership instances and roll back every write.
BEGIN;
-- Simulate an unrelated permissive policy inside this rolled-back fixture.
-- The restrictive guards must still secure our namespace.
CREATE POLICY squiroo_fixture_broad_receive ON realtime.messages FOR SELECT TO authenticated USING (true);
CREATE POLICY squiroo_fixture_broad_send ON realtime.messages FOR INSERT TO authenticated WITH CHECK (true);
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  peer_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  home uuid;
  another uuid;
  owner_topic text;
  old_peer_topic text;
  new_peer_topic text;
  outsider_topic text;
  invite text;
  expected integer;
  observed integer;
BEGIN
  IF has_schema_privilege('authenticated','squiroo_sync','USAGE')
    OR has_function_privilege('anon','squiroo_sync.broadcast_items_invalidated()','EXECUTE')
    OR has_function_privilege('authenticated','squiroo_sync.broadcast_items_invalidated()','EXECUTE')
    OR has_function_privilege('service_role','squiroo_sync.broadcast_items_invalidated()','EXECUTE') THEN
    RAISE EXCEPTION 'Broadcast trigger unexpectedly accessible';
  END IF;
  INSERT INTO auth.users(id,aud,role,email)
    SELECT u,'authenticated','authenticated',u||'@example.invalid'
    FROM unnest(ARRAY[owner_id,peer_id,other_id]) u;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  home := public.create_household('Fictional broadcast household');
  invite := public.get_household_invitation(home)->>'code';
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  PERFORM public.join_household(invite);
  PERFORM set_config('request.jwt.claim.sub',other_id::text,true);
  another := public.create_household('Fictional unrelated household');
  RESET ROLE;
  SELECT 'household-sync:'||membership_id::text INTO owner_topic FROM public.household_members WHERE household_id=home AND user_id=owner_id;
  SELECT 'household-sync:'||membership_id::text INTO old_peer_topic FROM public.household_members WHERE household_id=home AND user_id=peer_id;
  SELECT 'household-sync:'||membership_id::text INTO outsider_topic FROM public.household_members WHERE household_id=another AND user_id=other_id;

  -- A two-row statement must produce two private messages, not four.
  SELECT count(*) INTO expected FROM realtime.messages WHERE topic IN (owner_topic,old_peer_topic,outsider_topic);
  INSERT INTO public.household_items(household_id,id,kind,data)
    VALUES(home,'broadcast-fixture-a','cat','{}'::jsonb),(home,'broadcast-fixture-b','cat','{}'::jsonb);
  SELECT count(*) INTO observed FROM realtime.messages WHERE topic IN (owner_topic,old_peer_topic,outsider_topic);
  IF observed<>expected+2 OR NOT EXISTS(SELECT 1 FROM realtime.messages WHERE topic=owner_topic AND event='invalidate')
    OR NOT EXISTS(SELECT 1 FROM realtime.messages WHERE topic=old_peer_topic AND event='invalidate')
    OR EXISTS(SELECT 1 FROM realtime.messages WHERE topic IN (owner_topic,old_peer_topic) AND
      (private IS DISTINCT FROM true OR event IS DISTINCT FROM 'invalidate' OR (payload-'id') IS DISTINCT FROM '{}'::jsonb)) THEN
    RAISE EXCEPTION 'Unexpected broadcast fanout or payload';
  END IF;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  PERFORM set_config('realtime.topic',old_peer_topic,true);
  IF NOT row_security_active('realtime.messages') THEN RAISE EXCEPTION 'Broadcast RLS test requires an active non-bypass role'; END IF;
  IF NOT EXISTS(SELECT 1 FROM realtime.messages WHERE topic=old_peer_topic) THEN
    RAISE EXCEPTION 'Current member cannot read own broadcast';
  END IF;
  PERFORM set_config('realtime.topic',owner_topic,true);
  IF EXISTS(SELECT 1 FROM realtime.messages WHERE topic=owner_topic) THEN
    RAISE EXCEPTION 'Peer can read another instance';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',other_id::text,true);
  PERFORM set_config('realtime.topic',old_peer_topic,true);
  IF EXISTS(SELECT 1 FROM realtime.messages WHERE topic=old_peer_topic) THEN
    RAISE EXCEPTION 'Unrelated member can read private broadcast';
  END IF;
  RESET ROLE;
  -- Deliberate synthetic deletion to model a future lifecycle transition;
  -- no removal API is provided and no production deletion is performed.
  DELETE FROM public.household_members WHERE household_id=home AND user_id=peer_id;
  SELECT count(*) INTO expected FROM realtime.messages WHERE topic=old_peer_topic;
  UPDATE public.household_items SET data='{"fixture":true}' WHERE household_id=home AND id IN ('broadcast-fixture-a','broadcast-fixture-b');
  IF (SELECT count(*) FROM realtime.messages WHERE topic=old_peer_topic)<>expected THEN
    RAISE EXCEPTION 'Retired instance received later invalidation';
  END IF;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  PERFORM set_config('realtime.topic',old_peer_topic,true);
  IF EXISTS(SELECT 1 FROM realtime.messages WHERE topic=old_peer_topic) THEN
    RAISE EXCEPTION 'Retired instance retained read authorization';
  END IF;
  PERFORM public.join_household(invite);
  RESET ROLE;
  SELECT 'household-sync:'||membership_id::text INTO new_peer_topic FROM public.household_members WHERE household_id=home AND user_id=peer_id;
  IF new_peer_topic IS NULL OR new_peer_topic=old_peer_topic THEN RAISE EXCEPTION 'Membership topic reused'; END IF;
  DELETE FROM public.household_items WHERE household_id=home AND id IN ('broadcast-fixture-a','broadcast-fixture-b');
  IF NOT EXISTS(SELECT 1 FROM realtime.messages WHERE topic=new_peer_topic AND event='invalidate' AND payload-'id'='{}'::jsonb AND private)
    OR (SELECT count(*) FROM realtime.messages WHERE topic=old_peer_topic)<>expected THEN
    RAISE EXCEPTION 'Post-rejoin invalidation routed to wrong instance';
  END IF;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('realtime.topic',old_peer_topic,true);
  IF EXISTS(SELECT 1 FROM realtime.messages WHERE topic=old_peer_topic) THEN
    RAISE EXCEPTION 'New membership can read retired instance';
  END IF;
  PERFORM set_config('realtime.topic',new_peer_topic,true);
  IF NOT EXISTS(SELECT 1 FROM realtime.messages WHERE topic=new_peer_topic) THEN RAISE EXCEPTION 'New topic inaccessible'; END IF;
  -- The server alone can publish the reserved namespace, even for the owner.
  BEGIN
    INSERT INTO realtime.messages(topic,extension,event,payload,private) VALUES(new_peer_topic,'broadcast','invalidate','{}'::jsonb,true);
    RAISE EXCEPTION 'Client can publish private invalidation';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
END;
$test$;
ROLLBACK;
SELECT 'PASS: private household broadcasts and retired instance isolation';
