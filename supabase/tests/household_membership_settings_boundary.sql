-- Synthetic isolated lifecycle only, all writes roll back.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid(); peer_id uuid:=gen_random_uuid();
  home uuid; invite text; owner_instance uuid; old_instance uuid; new_instance uuid;
  random_id uuid:=gen_random_uuid(); before_invite jsonb; before_members jsonb;
  f record;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) THEN RAISE EXCEPTION 'Isolated empty database required'; END IF;
  FOR f IN SELECT p.oid,p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname LIKE 'membership_%'
  LOOP
    IF f.prosecdef OR has_function_privilege('anon',f.oid,'EXECUTE')
      OR has_function_privilege('service_role',f.oid,'EXECUTE')
      OR NOT has_function_privilege('authenticated',f.oid,'EXECUTE') THEN
      RAISE EXCEPTION 'Invalid settings boundary privileges';
    END IF;
  END LOOP;
  INSERT INTO auth.users(id,aud,role,email)
    SELECT u,'authenticated','authenticated',u||'@example.invalid' FROM unnest(ARRAY[owner_id,peer_id]) u;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  home:=public.create_normalized_household('Fictional scoped settings home');
  invite:=public.get_household_invitation(home)->>'code';
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  PERFORM public.join_household(invite);
  RESET ROLE;
  SELECT membership_id INTO owner_instance FROM public.household_members WHERE household_id=home AND user_id=owner_id;
  SELECT membership_id INTO old_instance FROM public.household_members WHERE household_id=home AND user_id=peer_id;
  DELETE FROM public.household_members WHERE household_id=home AND user_id=peer_id;
  SET LOCAL ROLE authenticated;
  PERFORM public.join_household(invite);
  RESET ROLE;
  SELECT membership_id INTO new_instance FROM public.household_members WHERE household_id=home AND user_id=peer_id;
  IF new_instance IS NULL OR new_instance=old_instance THEN RAISE EXCEPTION 'Rejoin reused instance'; END IF;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  before_invite:=public.membership_get_household_invitation(home,owner_instance);
  before_members:=public.membership_get_household_membership(home,owner_instance);
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  IF public.membership_get_household_invitation(home,new_instance)->>'role' IS DISTINCT FROM 'member' THEN RAISE EXCEPTION 'Valid new member denied'; END IF;
  BEGIN
    PERFORM public.membership_get_household_invitation(home,old_instance);
    RAISE EXCEPTION 'Retired instance accepted: get_household_invitation';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.membership_get_household_membership(home,old_instance);
    RAISE EXCEPTION 'Retired instance accepted: get_household_membership';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.membership_get_restock_email_preference(home,old_instance);
    RAISE EXCEPTION 'Retired instance accepted: get_restock_email_preference';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.membership_change_household_invitation(home,old_instance,random_id,false);
    RAISE EXCEPTION 'Retired instance accepted: change_household_invitation';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.membership_transfer_household_ownership(home,old_instance,random_id,new_instance);
    RAISE EXCEPTION 'Retired instance accepted: transfer_household_ownership';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.membership_save_inventory_consumption_rule_checked(home,old_instance,'fictional-missing','packages',NULL,'{}'::jsonb);
    RAISE EXCEPTION 'Retired instance accepted: save_inventory_consumption_rule_checked';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.membership_delete_inventory_consumption_rule(home,old_instance,'fictional-missing',random_id);
    RAISE EXCEPTION 'Retired instance accepted: delete_inventory_consumption_rule';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.membership_set_restock_email_preference(home,old_instance,false);
    RAISE EXCEPTION 'Retired instance accepted: set_restock_email_preference';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.membership_save_active_promotion(home,old_instance,random_id,0,'{}'::jsonb);
    RAISE EXCEPTION 'Retired instance accepted: save_active_promotion';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.membership_save_household_food_budget(home,old_instance,0,'{}'::jsonb);
    RAISE EXCEPTION 'Retired instance accepted: save_household_food_budget';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.membership_change_household_invitation(home,new_instance,(before_invite->>'revision')::uuid,false);
    RAISE EXCEPTION 'Non-owner can disable invitation';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  IF public.membership_get_household_invitation(home,owner_instance) IS DISTINCT FROM before_invite
    OR public.membership_get_household_membership(home,owner_instance) IS DISTINCT FROM before_members THEN
    RAISE EXCEPTION 'Denied setting changed shared state';
  END IF;
  IF public.membership_change_household_invitation(home,owner_instance,(before_invite->>'revision')::uuid,true)->>'code' = invite THEN
    RAISE EXCEPTION 'Current owner rotation did not update code';
  END IF;
  IF public.membership_transfer_household_ownership(home,owner_instance,(before_members->>'revision')::uuid,new_instance)->'members' IS NULL THEN
    RAISE EXCEPTION 'Current ownership transfer failed';
  END IF;
  RESET ROLE;
  IF (SELECT created_by FROM public.households WHERE id=home) IS DISTINCT FROM peer_id THEN RAISE EXCEPTION 'Ownership not transferred'; END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: scoped settings reject retired membership and preserve owner authority';
