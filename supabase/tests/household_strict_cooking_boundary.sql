-- Only empty disposable stacks; fictional records and temporary rollout roll back.
BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); h uuid; mid uuid; rid text:=gen_random_uuid()::text; recook_id text:=gen_random_uuid()::text;
  loc text; sid text; pid text; freezer_id text:='freezer-layout:'||gen_random_uuid(); box_id text:='freezer-box:'||gen_random_uuid(); stock jsonb; recipe jsonb; prior jsonb; req jsonb; receipt jsonb;
  today date:=(statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  plan_id text:='plan:'||(today-1)::text; old_plan_id text:='plan:'||(today-61)::text;
  names text[]:=ARRAY['set_normalized_cooking_slot','complete_normalized_cooking','recook_normalized_meal','set_normalized_dated_meal_plan',
    'complete_normalized_dated_meal_plan','clear_normalized_meal_plan_history'];
  ops uuid[]:=ARRAY[gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid()];
  bad_op uuid:=gen_random_uuid(); legacy_op uuid:=gen_random_uuid(); legacy_req jsonb;
  requests jsonb[]:=ARRAY[]::jsonb[]; name text; routine regprocedure; op uuid; i integer; operation_count bigint;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) OR EXISTS(SELECT 1 FROM auth.users)
    OR EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes) OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes) THEN
    RAISE EXCEPTION 'Empty disposable stack required'; END IF;
  FOREACH name IN ARRAY names LOOP
    routine:=('public.'||name||'(uuid,uuid,jsonb)')::regprocedure;
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid=routine)
      OR NOT has_function_privilege('authenticated',routine,'EXECUTE')
      OR has_function_privilege('anon',routine,'EXECUTE') OR has_function_privilege('service_role',routine,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected route security: %',name; END IF;
  END LOOP;
  INSERT INTO auth.users(id,aud,role,email) VALUES(actor,'authenticated','authenticated',actor||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  SET LOCAL ROLE authenticated;
  h:=public.create_normalized_household('Fictional strict cooking');
  SELECT id INTO STRICT loc FROM public.household_items WHERE household_id=h AND kind='location' AND data->>'type'='cabinet';
  stock:=public.create_normalized_manual_stock(h,gen_random_uuid(),jsonb_build_object('name','Fixture rice','ean','','locationId',loc,
    'freezerLayoutId',NULL,'freezerBoxId',NULL,'stockUnit','packages','packSize',500,'packUnit','g','closed',1,'opened',0,
    'openedRemaining',NULL,'remainingEstimated',false,'min',0,'expiry',''));
  sid:=stock->>'stockId';pid:=stock->>'productId';
  PERFORM public.mutate_normalized_freezer_layout(h,gen_random_uuid(),jsonb_build_object('id',freezer_id,
    'expectedLayouts',(SELECT coalesce(jsonb_agg(data ORDER BY id COLLATE "C"),'[]'::jsonb) FROM public.household_items WHERE household_id=h AND kind='freezer_layout'),
    'next',jsonb_build_object('id',freezer_id,'name','Fixture freezer','levels',1,'rows',1,'columns',1,'preferred',false,
      'compartments',jsonb_build_array(jsonb_build_object('id',box_id,'name','Box 1','level',0,'row',0,'column',0)))));

  recipe:=jsonb_build_object('name','Fixture cooked recipe','recipeServings',2,'ingredients','[]'::jsonb,
    'recipeIngredients',jsonb_build_array(jsonb_build_object('name','Rice','qty',250,'unit','g','stockId',sid,'productId',pid)));
  PERFORM public.mutate_normalized_recipe(h,gen_random_uuid(),jsonb_build_object('id',rid,'expected',NULL,'changes',recipe));
  PERFORM public.mutate_normalized_recipe(h,gen_random_uuid(),jsonb_build_object('id',recook_id,'expected',NULL,'changes',recipe||'{"name":"Fixture recook"}'));
  legacy_req:=jsonb_build_object('slot',1,'mealId',rid,'expected',NULL);
  PERFORM public.set_normalized_cooking_slot(h,legacy_op,legacy_req);
  PERFORM public.set_normalized_cooking_slot(h,gen_random_uuid(),jsonb_build_object('slot',1,'mealId',NULL,'expected',
    (SELECT data FROM public.household_items WHERE household_id=h AND id='cook:1')));
  RESET ROLE;
  -- Synthetic old completed plan and due plan only. The existing due test also
  -- moves this test-only rollout threshold within its rolled-back transaction.
  EXECUTE format('CREATE OR REPLACE FUNCTION public.normalized_meal_plan_automatic_from() RETURNS date LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS %L',
    format('SELECT %L::date',today-2));
  INSERT INTO public.household_storage_v2_transactions VALUES(h,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (h,old_plan_id,'plan',jsonb_build_object('id',old_plan_id,'date',(today-61)::text,'mealId',rid,'mealName','Fixture cooked recipe','portions',1,'done',true)),
    (h,plan_id,'plan',jsonb_build_object('id',plan_id,'date',(today-1)::text,'mealId',rid,'mealName','Fixture cooked recipe','portions',1,'done',false));
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=h;
  SELECT membership_id INTO STRICT mid FROM public.household_members WHERE household_id=h AND user_id=actor;
  SELECT count(*) INTO operation_count FROM public.inventory_operations WHERE household_id=h;
  INSERT INTO squiroo_mutation.strict_stock_homes VALUES(h);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.run_membership_inventory_workflow(h,mid,legacy_op,names[1],legacy_req);
    RAISE EXCEPTION 'Legacy cooking receipt adopted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  FOR i IN 1..array_length(names,1) LOOP
    name:=names[i]; op:=ops[i];
    IF i=1 THEN req:=legacy_req;
    ELSIF i=2 THEN
      req:=jsonb_build_object('cook',(SELECT data FROM public.household_items WHERE household_id=h AND id='cook:1'),
        'medium',2,'small',0,'freezerLayoutId',freezer_id,'freezerBoxId',box_id,'cookedServings',2,'expectedRecipeServings',2,
        'expectedRecipeIngredients',(SELECT data->'recipeIngredients' FROM public.household_items WHERE household_id=h AND id=rid));
    ELSIF i=3 THEN
      req:=jsonb_build_object('mealId',recook_id,'medium',1,'small',0,'freezerLayoutId',freezer_id,'freezerBoxId',box_id,'cookedServings',2,'expectedRecipeServings',2,
        'expectedRecipeIngredients',(SELECT data->'recipeIngredients' FROM public.household_items WHERE household_id=h AND id=recook_id));
    ELSIF i=4 THEN
      req:=jsonb_build_object('date',today::text,'mealId',recook_id,'portions',1,'expected',NULL);
    ELSIF i=5 THEN
      req:=jsonb_build_object('planId',plan_id,'expected',(SELECT data FROM public.household_items WHERE household_id=h AND id=plan_id));
    ELSE
      req:=jsonb_build_object('entries',jsonb_build_array((SELECT data FROM public.household_items WHERE household_id=h AND id=old_plan_id)));
    END IF;
    requests:=array_append(requests,req);
    BEGIN EXECUTE format('SELECT public.%I($1,$2,$3)',name) USING h,op,req; RAISE EXCEPTION 'Direct cooking route accepted: %',name;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    IF i=5 THEN
      -- A legacy due alias has no operation ID; the existing V2 write guard
      -- independently prevents unscoped deduction and the failed tx rolls back.
      BEGIN PERFORM public.complete_meal_plan(h,plan_id); RAISE EXCEPTION 'Legacy due plan mutated strict V2';
      EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
      IF (SELECT data->'portions' FROM public.household_items WHERE household_id=h AND id=rid) IS DISTINCT FROM '2'::jsonb
        OR (SELECT data->'done' FROM public.household_items WHERE household_id=h AND id=plan_id) IS DISTINCT FROM 'false'::jsonb THEN
        RAISE EXCEPTION 'Legacy due rejection wrote partial data'; END IF;
    END IF;
    receipt:=public.run_membership_inventory_workflow(h,mid,op,name,req);
    IF receipt->>'action' IS DISTINCT FROM name OR public.run_membership_inventory_workflow(h,mid,op,name,req) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN
      RAISE EXCEPTION 'Cooking replay mismatch: %',name; END IF;
    BEGIN EXECUTE format('SELECT public.%I($1,$2,$3)',name) USING h,op,req; RAISE EXCEPTION 'Direct cooking replay accepted: %',name;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    IF i=1 AND (SELECT data->>'mealId' FROM public.household_items WHERE household_id=h AND id='cook:1') IS DISTINCT FROM rid
      OR i=2 AND ((SELECT data->'portions' FROM public.household_items WHERE household_id=h AND id=rid) IS DISTINCT FROM '2'::jsonb
        OR (SELECT data->'openedRemaining' FROM public.household_items WHERE household_id=h AND id=sid) IS DISTINCT FROM '250'::jsonb
        OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=h AND id='cook:1'))
      OR i=3 AND ((SELECT data->'portions' FROM public.household_items WHERE household_id=h AND id=recook_id) IS DISTINCT FROM '1'::jsonb
        OR (SELECT data->'openedRemaining' FROM public.household_items WHERE household_id=h AND id=sid) IS DISTINCT FROM 'null'::jsonb)
      OR i=4 AND (SELECT data->>'mealId' FROM public.household_items WHERE household_id=h AND id='plan:'||today) IS DISTINCT FROM recook_id
      OR i=5 AND (receipt->>'status' IS DISTINCT FROM 'completed' OR (SELECT data->'portions' FROM public.household_items WHERE household_id=h AND id=rid) IS DISTINCT FROM '1'::jsonb)
      OR i=6 AND EXISTS(SELECT 1 FROM public.household_items WHERE household_id=h AND id=old_plan_id) THEN
      RAISE EXCEPTION 'Unexpected cooking state: %',name; END IF;
  END LOOP;
  BEGIN PERFORM public.run_membership_inventory_workflow(h,mid,bad_op,names[4],requests[4]);
    RAISE EXCEPTION 'Stale dated plan accepted'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  RESET ROLE;
  IF (SELECT count(*) FROM public.inventory_operations WHERE household_id=h)<>operation_count+6
    OR (SELECT count(*) FROM squiroo_mutation.operation_memberships WHERE household_id=h)<>6
    OR EXISTS(SELECT 1 FROM squiroo_mutation.operation_memberships WHERE operation_id IN (legacy_op,bad_op))
    OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes)
    OR EXISTS(SELECT 1 FROM public.household_storage_v2_transactions) THEN RAISE EXCEPTION 'Unexpected scope or receipt residue'; END IF;
END $test$;
ROLLBACK;
SELECT 'PASS: strict cooking slot, measured cooking, recook, dated plan, due deduction, history, replay and rollback';
