-- Only empty disposable stacks; fictional records roll back.
BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); h uuid; mid uuid; manual_id text; auto_id text:='loc-'||gen_random_uuid(); invalid_id text:='loc-'||gen_random_uuid();
  layout jsonb:='{"id":"kitchen-layout:household","walls":[{"id":"wall:a","name":"Fixture wall","width":24,"height":14,"furniture":[{"id":"a","name":"Existing","type":"shelf","color":"#F1E9D7","x":0,"y":0,"width":3,"height":2,"locationId":null}]}]}';
  actual jsonb; next_layout jsonb; request jsonb; receipt jsonb; child_request jsonb; child_op uuid;
  names text[]:=ARRAY['manage_normalized_pantry_location','rename_normalized_pantry_location','save_normalized_kitchen_layout','save_normalized_kitchen_layout_with_locations'];
  ops uuid[]:=ARRAY[gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid()];
  requests jsonb[]:=ARRAY[]::jsonb[]; name text; op uuid; i integer; pre_stock jsonb; operation_count bigint;
  legacy_op uuid:=gen_random_uuid(); bad_op uuid:=gen_random_uuid(); legacy_req jsonb:='{"mode":"create","name":"Fixture legacy location"}';
  helper constant regprocedure:='squiroo_mutation.save_kitchen_layout_inner(uuid,uuid,jsonb,uuid)'::regprocedure;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) OR EXISTS(SELECT 1 FROM auth.users)
    OR EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes) OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes) THEN
    RAISE EXCEPTION 'Empty disposable stack required'; END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid=helper) OR has_function_privilege('authenticated',helper,'EXECUTE')
    OR has_function_privilege('anon',helper,'EXECUTE') OR has_function_privilege('service_role',helper,'EXECUTE') THEN
    RAISE EXCEPTION 'Private kitchen helper permissions invalid'; END IF;
  INSERT INTO auth.users(id,aud,role,email) VALUES(actor,'authenticated','authenticated',actor||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  SET LOCAL ROLE authenticated;
  h:=public.create_normalized_household('Fictional strict kitchen');
  PERFORM public.manage_normalized_pantry_location(h,legacy_op,legacy_req);
  SELECT jsonb_agg(data ORDER BY id COLLATE "C") INTO pre_stock FROM public.household_items WHERE household_id=h AND kind='stock';
  RESET ROLE;
  SELECT membership_id INTO STRICT mid FROM public.household_members WHERE household_id=h AND user_id=actor;
  SELECT count(*) INTO operation_count FROM public.inventory_operations WHERE household_id=h;
  INSERT INTO squiroo_mutation.strict_stock_homes VALUES(h);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.run_membership_inventory_workflow(h,mid,legacy_op,names[1],legacy_req);
    RAISE EXCEPTION 'Legacy location receipt adopted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  FOR i IN 1..array_length(names,1) LOOP
    name:=names[i]; op:=ops[i];
    IF i=1 THEN request:='{"mode":"create","name":"Fixture manual shelf"}';
    ELSIF i=2 THEN request:=jsonb_build_object('locationId',manual_id,'expectedName','Fixture manual shelf','name','Fixture renamed shelf');
    ELSIF i=3 THEN
      layout:=jsonb_set(layout,'{walls,0,furniture,0,locationId}',to_jsonb(manual_id));
      request:=jsonb_build_object('expected',NULL,'next',layout);
    ELSE
      SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=h AND kind='kitchen_layout';
      next_layout:=jsonb_set(actual,'{walls,0,furniture}',actual#>'{walls,0,furniture}'||
        '[{"id":"b","name":"Bowl","type":"fruit-bowl","color":"#F1E9D7","x":3,"y":0,"width":3,"height":2,"locationId":null}]'::jsonb);
      request:=jsonb_build_object('expected',actual,'next',next_layout,'autoLocations',jsonb_build_array(jsonb_build_object('itemId','b','locationId',auto_id)));
      BEGIN
        PERFORM public.run_membership_inventory_workflow(h,mid,bad_op,name,request||jsonb_build_object(
          'next',jsonb_set(next_layout,'{walls,0,furniture,1,x}','1'),
          'autoLocations',jsonb_build_array(jsonb_build_object('itemId','b','locationId',invalid_id))));
        RAISE EXCEPTION 'Invalid nested geometry accepted';
      EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
      IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=h AND id=invalid_id)
        OR (SELECT data FROM public.household_items WHERE household_id=h AND id='kitchen-layout:household') IS DISTINCT FROM actual THEN
        RAISE EXCEPTION 'Nested failure wrote partial locations/layout'; END IF;
    END IF;
    requests:=array_append(requests,request);
    BEGIN EXECUTE format('SELECT public.%I($1,$2,$3)',name) USING h,op,request; RAISE EXCEPTION 'Direct kitchen route accepted: %',name;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    IF i=2 THEN
      BEGIN PERFORM public.rename_pantry_location(h,op,request); RAISE EXCEPTION 'Legacy rename accepted V2';
      EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
    ELSIF i=3 THEN
      BEGIN PERFORM public.save_kitchen_layout(h,op,jsonb_set(request,'{next,walls,0,furniture,0,locationId}','null')); RAISE EXCEPTION 'Legacy layout accepted V2';
      EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
    END IF;
    receipt:=public.run_membership_inventory_workflow(h,mid,op,name,request);
    IF receipt->>'action' IS DISTINCT FROM name OR public.run_membership_inventory_workflow(h,mid,op,name,request) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN
      RAISE EXCEPTION 'Kitchen replay mismatch: %',name; END IF;
    BEGIN EXECUTE format('SELECT public.%I($1,$2,$3)',name) USING h,op,request; RAISE EXCEPTION 'Direct kitchen replay accepted: %',name;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    IF i=1 THEN manual_id:=receipt->>'locationId';
    ELSIF i=2 AND (SELECT data->>'customName' FROM public.household_items WHERE household_id=h AND id=manual_id) IS DISTINCT FROM 'Fixture renamed shelf' THEN
      RAISE EXCEPTION 'Rename failed';
    ELSIF i=3 AND (SELECT data FROM public.household_items WHERE household_id=h AND id='kitchen-layout:household') IS DISTINCT FROM layout THEN
      RAISE EXCEPTION 'Direct scoped layout failed';
    ELSIF i=4 AND (receipt->'createdLocations' IS DISTINCT FROM jsonb_build_array(jsonb_build_object('itemId','b','locationId',auto_id,'name','Fixture wall – Bowl'))
      OR (SELECT data#>>'{walls,0,furniture,1,locationId}' FROM public.household_items WHERE household_id=h AND id='kitchen-layout:household') IS DISTINCT FROM auto_id) THEN
      RAISE EXCEPTION 'Nested automatic layout failed'; END IF;
  END LOOP;
  RESET ROLE;
  -- The nested child keeps its own internal receipt, exactly once, but is
  -- not an independently authorized membership operation or replay target.
  SELECT o.operation_id,o.request->'payload' INTO STRICT child_op,child_request FROM public.inventory_operations o
    WHERE o.household_id=h AND o.request->>'action'='save_normalized_kitchen_layout' AND o.operation_id<>ops[3];
  IF child_op=ops[4] OR child_request->'expected' IS DISTINCT FROM requests[4]->'expected'
    OR child_request#>>'{next,walls,0,furniture,1,locationId}' IS DISTINCT FROM auto_id
    OR EXISTS(SELECT 1 FROM squiroo_mutation.operation_memberships WHERE operation_id=child_op) THEN
    RAISE EXCEPTION 'Child receipt trace or binding changed'; END IF;
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.save_normalized_kitchen_layout(h,child_op,child_request); RAISE EXCEPTION 'Direct nested receipt replay accepted';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.run_membership_inventory_workflow(h,mid,child_op,names[3],child_request); RAISE EXCEPTION 'Scoped nested receipt adopted';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM squiroo_mutation.save_kitchen_layout_inner(h,gen_random_uuid(),child_request,ops[4]); RAISE EXCEPTION 'Private helper callable';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF (SELECT jsonb_agg(data ORDER BY id COLLATE "C") FROM public.household_items WHERE household_id=h AND kind='stock') IS DISTINCT FROM pre_stock
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=h AND kind='purchase') THEN RAISE EXCEPTION 'Kitchen altered stock or expenses'; END IF;
  RESET ROLE;
  -- Even trusted test-only invocation cannot reuse a completed parent. A
  -- synthetic marker matching that parent's exact operation/workflow is not
  -- enough without its still-in-progress operation row.
  INSERT INTO squiroo_mutation.stock_scopes VALUES(h,pg_current_xact_id(),actor,mid,ops[4],names[4]);
  BEGIN PERFORM squiroo_mutation.save_kitchen_layout_inner(h,gen_random_uuid(),child_request,ops[4]);
    RAISE EXCEPTION 'Completed parent reopened private child'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM squiroo_mutation.save_kitchen_layout_inner(h,gen_random_uuid(),child_request,ops[3]);
    RAISE EXCEPTION 'Mismatched parent authorized private child'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  DELETE FROM squiroo_mutation.stock_scopes WHERE household_id=h;
  IF (SELECT count(*) FROM public.inventory_operations WHERE household_id=h)<>operation_count+5
    OR (SELECT count(*) FROM squiroo_mutation.operation_memberships WHERE household_id=h)<>4
    OR EXISTS(SELECT 1 FROM squiroo_mutation.operation_memberships WHERE operation_id IN (legacy_op,bad_op,child_op))
    OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes)
    OR EXISTS(SELECT 1 FROM public.household_storage_v2_transactions) THEN RAISE EXCEPTION 'Unexpected scope or receipt residue'; END IF;
END $test$;
ROLLBACK;
SELECT 'PASS: strict kitchen nested operation trace, location management, rename, geometry rollback, exact replay and no adoption';
