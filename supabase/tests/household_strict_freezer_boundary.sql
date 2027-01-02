-- Only empty disposable stacks; fictional rows roll back.
BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); h uuid; mid uuid; batch uuid:=gen_random_uuid();
  layout_id text:='freezer-layout:'||gen_random_uuid(); box_id text:='freezer-box:'||gen_random_uuid();
  action_names text[]:=ARRAY['mutate_normalized_freezer_layout','create_normalized_freezer_batch','adjust_normalized_freezer_portion',
    'transfer_normalized_freezer_portions','edit_normalized_freezer_ingredient','clear_normalized_freezer_batch'];
  operations uuid[]:=ARRAY[gen_random_uuid(),batch,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid()];
  requests jsonb[]:=ARRAY[]::jsonb[]; req jsonb; receipt jsonb; replay jsonb; prior jsonb; current_row jsonb; name text; routine regprocedure; op uuid;
  operation_count bigint; i integer; bad_op uuid:=gen_random_uuid(); legacy_op uuid:=gen_random_uuid(); legacy_req jsonb;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) OR EXISTS(SELECT 1 FROM auth.users)
    OR EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes) OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes) THEN
    RAISE EXCEPTION 'Empty disposable stack required'; END IF;
  FOREACH name IN ARRAY action_names LOOP
    routine:=('public.'||name||'(uuid,uuid,jsonb)')::regprocedure;
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid=routine)
      OR NOT has_function_privilege('authenticated',routine,'EXECUTE')
      OR has_function_privilege('anon',routine,'EXECUTE') OR has_function_privilege('service_role',routine,'EXECUTE')
      OR strpos(pg_get_functiondef(routine),'require_stock_scope')=0 THEN RAISE EXCEPTION 'Unexpected route security: %',name; END IF;
  END LOOP;
  INSERT INTO auth.users(id,aud,role,email) VALUES(actor,'authenticated','authenticated',actor||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  SET LOCAL ROLE authenticated;
  h:=public.create_normalized_household('Fictional strict freezer');
  SELECT jsonb_build_object('id',layout_id,'expectedLayouts',coalesce(jsonb_agg(data ORDER BY id COLLATE "C"),'[]'::jsonb),
    'next',jsonb_build_object('id',layout_id,'name','Fixture freezer','levels',1,'rows',1,'columns',1,
      'preferred',false,'compartments',jsonb_build_array(jsonb_build_object('id',box_id,'name','Box 1','level',0,'row',0,'column',0))))
    INTO legacy_req FROM public.household_items WHERE household_id=h AND kind='freezer_layout';
  PERFORM public.mutate_normalized_freezer_layout(h,legacy_op,legacy_req);
  RESET ROLE;
  SELECT membership_id INTO STRICT mid FROM public.household_members WHERE household_id=h AND user_id=actor;
  SELECT count(*) INTO operation_count FROM public.inventory_operations WHERE household_id=h;
  INSERT INTO squiroo_mutation.strict_stock_homes VALUES(h);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.run_membership_inventory_workflow(h,mid,legacy_op,action_names[1],legacy_req);
    RAISE EXCEPTION 'Legacy layout receipt adopted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  FOR i IN 1..array_length(action_names,1) LOOP
    name:=action_names[i]; op:=operations[i];
    IF i=1 THEN
      SELECT jsonb_build_object('id',layout_id,'expectedLayouts',jsonb_agg(data ORDER BY id COLLATE "C"),'next',
        (legacy_req->'next')||'{"preferred":true}'::jsonb) INTO req FROM public.household_items WHERE household_id=h AND kind='freezer_layout';
    ELSIF i=2 THEN
      req:=jsonb_build_object('meal',jsonb_build_object('id',batch,'name','Fixture frozen ingredient','date','2026-12-19',
        'portions',3,'small',0,'location','Fixture freezer','box','','category','','photoPath','','pdfPath','','recipeUrl','','recipeText','',
        'ingredients','[]'::jsonb,'freezerItemType','ingredient'));
    ELSIF i=3 THEN
      req:=jsonb_build_object('mealId',batch::text,'size','any','delta',1);
    ELSIF i=4 THEN
      req:=jsonb_build_object('id',batch,'total',4,'source',jsonb_build_object('location','Fixture freezer','box',''),
        'destination',jsonb_build_object('location','Fixture freezer','box',box_id),
        'expectedLocations',jsonb_build_array(jsonb_build_object('location','Fixture freezer','box','','medium',4,'small',0)));
    ELSE
      SELECT data INTO STRICT prior FROM public.household_items WHERE household_id=h AND id=batch::text;
      IF i=5 THEN
        req:=jsonb_build_object('id',batch,'expected',prior,'changes',jsonb_build_object('name','Renamed ingredient','date','2026-12-19',
          'category','Other','freezerItemType','ingredient'));
      ELSE
        req:=jsonb_build_object('id',batch,'expected',prior);
      END IF;
    END IF;
    requests:=array_append(requests,req);
    BEGIN EXECUTE format('SELECT public.%I($1,$2,$3)',name) USING h,op,req; RAISE EXCEPTION 'Direct freezer route accepted: %',name;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    receipt:=public.run_membership_inventory_workflow(h,mid,op,name,req);
    replay:=public.run_membership_inventory_workflow(h,mid,op,name,req);
    IF receipt->>'action' IS DISTINCT FROM name OR replay IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN
      RAISE EXCEPTION 'Freezer receipt replay mismatch: %',name; END IF;
    BEGIN EXECUTE format('SELECT public.%I($1,$2,$3)',name) USING h,op,req; RAISE EXCEPTION 'Direct freezer replay accepted: %',name;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    IF i=1 AND (SELECT data->'preferred' FROM public.household_items WHERE household_id=h AND id=layout_id) IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION 'Layout update failed';
    ELSIF i>1 THEN
      SELECT data INTO STRICT current_row FROM public.household_items WHERE household_id=h AND id=batch::text;
      IF i=2 AND current_row->'portions' IS DISTINCT FROM '3'::jsonb
        OR i=3 AND current_row->'portions' IS DISTINCT FROM '4'::jsonb
        OR i=4 AND (current_row->'portions' IS DISTINCT FROM '4'::jsonb OR current_row->>'box' IS DISTINCT FROM box_id)
        OR i=5 AND current_row IS DISTINCT FROM prior||(req->'changes')
        OR i=6 AND (current_row->'portions' IS DISTINCT FROM '0'::jsonb OR current_row->>'name' IS DISTINCT FROM 'Renamed ingredient') THEN
        RAISE EXCEPTION 'Unexpected freezer state: %',name; END IF;
    END IF;
  END LOOP;
  BEGIN PERFORM public.run_membership_inventory_workflow(h,mid,bad_op,action_names[6],requests[6]);
    RAISE EXCEPTION 'Stale clear accepted'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  RESET ROLE;
  IF (SELECT count(*) FROM public.inventory_operations WHERE household_id=h)<>operation_count+6
    OR (SELECT count(*) FROM squiroo_mutation.operation_memberships WHERE household_id=h)<>6
    OR EXISTS(SELECT 1 FROM squiroo_mutation.operation_memberships WHERE operation_id IN (legacy_op,bad_op))
    OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes)
    OR EXISTS(SELECT 1 FROM public.household_storage_v2_transactions) THEN RAISE EXCEPTION 'Unexpected scope or receipt residue'; END IF;
END $test$;
ROLLBACK;
SELECT 'PASS: strict freezer layout, creation, adjustment, relocation, ingredient edit, clear, replay and rollback';
