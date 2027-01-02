-- Run in an empty disposable environment. All synthetic writes roll back.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid(); peer_id uuid:=gen_random_uuid(); outsider_id uuid:=gen_random_uuid();
  home uuid; other_home uuid; invite text; old_instance uuid; new_instance uuid; owner_instance uuid; outsider_instance uuid;
  op uuid:=gen_random_uuid(); legacy_op uuid:=gen_random_uuid(); failed_op uuid:=gen_random_uuid(); next_op uuid:=gen_random_uuid();
  workflow constant text:='add_normalized_manual_shopping_item';
  payload constant jsonb:='{"name":"Fictional scoped shopping"}';
  first_receipt jsonb; replay jsonb; actor_role text;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) THEN RAISE EXCEPTION 'Isolated empty database required'; END IF;
  IF has_table_privilege('authenticated','squiroo_mutation.operation_memberships','SELECT')
    OR has_table_privilege('authenticated','squiroo_mutation.operation_memberships','INSERT')
    OR has_schema_privilege('anon','squiroo_mutation','USAGE')
    OR has_schema_privilege('service_role','squiroo_mutation','USAGE')
    OR EXISTS(SELECT 1 FROM pg_proc WHERE oid IN ('public.run_membership_inventory_workflow(uuid,uuid,uuid,text,jsonb)'::regprocedure,
      'public.reconcile_membership_inventory_consumption(uuid,uuid)'::regprocedure) AND prosecdef) THEN
    RAISE EXCEPTION 'Unexpected private mutation scope permissions';
  END IF;
  FOR actor_role IN SELECT unnest(ARRAY['anon','service_role']) LOOP
    IF has_function_privilege(actor_role,'public.run_membership_inventory_workflow(uuid,uuid,uuid,text,jsonb)','EXECUTE')
      OR has_function_privilege(actor_role,'public.reconcile_membership_inventory_consumption(uuid,uuid)','EXECUTE')
      OR has_function_privilege(actor_role,'squiroo_mutation.lock_scope(uuid,uuid,uuid)','EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected callable scope';
    END IF;
  END LOOP;
  INSERT INTO auth.users(id,aud,role,email)
    SELECT u,'authenticated','authenticated',u||'@example.invalid' FROM unnest(ARRAY[owner_id,peer_id,outsider_id]) u;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  home:=public.create_normalized_household('Fictional mutation household');
  invite:=public.get_household_invitation(home)->>'code';
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  PERFORM public.join_household(invite);
  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  other_home:=public.create_normalized_household('Fictional other household');
  RESET ROLE;
  SELECT membership_id INTO old_instance FROM public.household_members WHERE household_id=home AND user_id=peer_id;
  SELECT membership_id INTO owner_instance FROM public.household_members WHERE household_id=home AND user_id=owner_id;
  SELECT membership_id INTO outsider_instance FROM public.household_members WHERE household_id=other_home AND user_id=outsider_id;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  BEGIN
    PERFORM public.run_membership_inventory_workflow(home,old_instance,op,workflow,payload);
    RAISE EXCEPTION 'Outsider accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.run_membership_inventory_workflow(home,outsider_instance,op,workflow,payload);
    RAISE EXCEPTION 'Cross-household instance accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  BEGIN
    PERFORM public.run_membership_inventory_workflow(home,owner_instance,op,workflow,payload);
    RAISE EXCEPTION 'Other member instance accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.run_membership_inventory_workflow(home,NULL,op,workflow,payload);
    RAISE EXCEPTION 'Null instance accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.run_membership_inventory_workflow(home,old_instance,failed_op,'transfer_household_ownership',payload);
    RAISE EXCEPTION 'Non-allowlisted RPC accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.run_membership_inventory_workflow(home,old_instance,failed_op,workflow,'{"name":""}');
    RAISE EXCEPTION 'Invalid underlying payload accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  RESET ROLE;
  IF EXISTS(SELECT 1 FROM squiroo_mutation.operation_memberships WHERE household_id=home) THEN
    RAISE EXCEPTION 'Failed scope or workflow left a binding';
  END IF;
  SET LOCAL ROLE authenticated;
  first_receipt:=public.run_membership_inventory_workflow(home,old_instance,op,workflow,payload);
  replay:=public.run_membership_inventory_workflow(home,old_instance,op,workflow,payload);
  IF first_receipt->'replayed' IS DISTINCT FROM 'false'::jsonb OR replay IS DISTINCT FROM first_receipt||'{"replayed":true}'::jsonb
    OR (SELECT count(*) FROM public.household_items WHERE household_id=home AND kind='shopping')<>1 THEN
    RAISE EXCEPTION 'Same-instance retry did not conserve the original receipt';
  END IF;
  BEGIN
    PERFORM public.run_membership_inventory_workflow(home,old_instance,op,workflow,'{"name":"Different"}');
    RAISE EXCEPTION 'Changed payload accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM public.add_normalized_manual_shopping_item(home,legacy_op,payload);
  BEGIN
    PERFORM public.run_membership_inventory_workflow(home,old_instance,legacy_op,workflow,payload);
    RAISE EXCEPTION 'Legacy receipt adopted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF jsonb_typeof(public.reconcile_membership_inventory_consumption(home,old_instance)) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Unexpected reconciliation result';
  END IF;
  RESET ROLE;

  -- Synthetic lifecycle only: no membership-removal endpoint is implemented.
  DELETE FROM public.household_members WHERE household_id=home AND user_id=peer_id;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.run_membership_inventory_workflow(home,old_instance,op,workflow,payload);
    RAISE EXCEPTION 'Retired instance receipt accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.reconcile_membership_inventory_consumption(home,old_instance);
    RAISE EXCEPTION 'Retired reconciliation accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM public.join_household(invite);
  RESET ROLE;
  SELECT membership_id INTO new_instance FROM public.household_members WHERE household_id=home AND user_id=peer_id;
  IF new_instance IS NULL OR new_instance=old_instance THEN RAISE EXCEPTION 'Rejoin reused instance'; END IF;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.run_membership_inventory_workflow(home,old_instance,next_op,workflow,payload);
    RAISE EXCEPTION 'Stale in-flight write accepted after rejoin';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.run_membership_inventory_workflow(home,new_instance,op,workflow,payload);
    RAISE EXCEPTION 'New instance adopted old receipt';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM public.run_membership_inventory_workflow(home,new_instance,next_op,workflow,payload);
  RESET ROLE;
  IF (SELECT count(*) FROM squiroo_mutation.operation_memberships WHERE household_id=home)<>2
    OR (SELECT membership_id FROM squiroo_mutation.operation_memberships WHERE household_id=home AND operation_id=op) IS DISTINCT FROM old_instance
    OR (SELECT membership_id FROM squiroo_mutation.operation_memberships WHERE household_id=home AND operation_id=next_op) IS DISTINCT FROM new_instance
    OR (SELECT count(*) FROM public.household_items WHERE household_id=home AND kind='shopping')<>3 THEN
    RAISE EXCEPTION 'Mutation bindings or stock records not conserved';
  END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: scoped mutation authorization, receipt binding and synthetic rejoin';
