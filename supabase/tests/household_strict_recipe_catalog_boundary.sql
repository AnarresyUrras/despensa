-- Disposable empty stack; fictional rows rollback, production remains dormant.
BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); h uuid; mid uuid; loc text; pid text; sid text; rid text:=gen_random_uuid()::text;
  product_before jsonb; recipe_before jsonb; linked_recipe jsonb; request jsonb; result jsonb;
  edit_op uuid:=gen_random_uuid(); assign_op uuid:=gen_random_uuid(); catalog_op uuid:=gen_random_uuid(); rejected_op uuid:=gen_random_uuid();
  spoon_op uuid:=gen_random_uuid(); spoon_stale_op uuid:=gen_random_uuid();
  stock_before jsonb; history_before jsonb; stock_after jsonb; history_after jsonb; operation_count bigint;
  name text; routine regprocedure;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) OR EXISTS(SELECT 1 FROM auth.users)
    OR EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes) OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes) THEN
    RAISE EXCEPTION 'Empty disposable stack required';
  END IF;
  FOREACH name IN ARRAY ARRAY['mutate_normalized_recipe','assign_normalized_recipe_stock','mutate_normalized_catalog_offer'] LOOP
    routine:=('public.'||name||'(uuid,uuid,jsonb)')::regprocedure;
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid=routine)
      OR NOT has_function_privilege('authenticated',routine,'EXECUTE')
      OR has_function_privilege('anon',routine,'EXECUTE') OR has_function_privilege('service_role',routine,'EXECUTE')
      OR strpos(pg_get_functiondef(routine),'require_stock_scope')=0 THEN RAISE EXCEPTION 'Unexpected route security: %',name; END IF;
  END LOOP;
  INSERT INTO auth.users(id,aud,role,email) VALUES(actor,'authenticated','authenticated',actor||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  SET LOCAL ROLE authenticated;
  h:=public.create_normalized_household('Fictional strict metadata');
  SELECT id INTO STRICT loc FROM public.household_items WHERE household_id=h AND kind='location' AND data->>'type'='cabinet';
  result:=public.create_normalized_manual_stock(h,gen_random_uuid(),jsonb_build_object(
    'name','Fixture cream','ean','1234','locationId',loc,'freezerLayoutId',NULL,'freezerBoxId',NULL,
    'stockUnit','packages','packSize',200,'packUnit','g','closed',2,'opened',0,
    'openedRemaining',NULL,'remainingEstimated',false,'min',0,'expiry',''));
  pid:=result->>'productId'; sid:=result->>'stockId';
  PERFORM public.mutate_normalized_recipe(h,gen_random_uuid(),jsonb_build_object('id',rid,'expected',NULL,'changes',
      jsonb_build_object('name','Fixture soup','recipeServings',2,'ingredients','[]'::jsonb,
        'recipeIngredients',jsonb_build_array(jsonb_build_object('name','cream','qty',150,'unit','g')))));
  SELECT data INTO STRICT product_before FROM public.household_items WHERE household_id=h AND id=pid;
  SELECT data INTO STRICT recipe_before FROM public.household_items WHERE household_id=h AND id=rid;
  SELECT jsonb_agg(data ORDER BY id COLLATE "C") INTO stock_before FROM public.household_items WHERE household_id=h AND kind='stock';
  SELECT jsonb_agg(data ORDER BY id COLLATE "C") INTO history_before FROM public.household_items WHERE household_id=h AND kind IN ('log','purchase');
  RESET ROLE;
  SELECT membership_id INTO STRICT mid FROM public.household_members WHERE household_id=h AND user_id=actor;
  SELECT count(*) INTO operation_count FROM public.inventory_operations WHERE household_id=h;
  INSERT INTO squiroo_mutation.strict_stock_homes VALUES(h);
  SET LOCAL ROLE authenticated;
  request:=jsonb_build_object('id',rid,'expected',recipe_before,'changes',jsonb_build_object('recipeIngredients',
    jsonb_build_array(jsonb_build_object('name','cream','qty',1,'unit','Stk'))));
  BEGIN PERFORM public.mutate_normalized_recipe(h,edit_op,request); RAISE EXCEPTION 'Direct recipe edit accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  result:=public.run_membership_inventory_workflow(h,mid,edit_op,'mutate_normalized_recipe',request);
  IF public.run_membership_inventory_workflow(h,mid,edit_op,'mutate_normalized_recipe',request) IS DISTINCT FROM result||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Recipe replay failed'; END IF;
  BEGIN PERFORM public.run_membership_inventory_workflow(h,mid,rejected_op,'mutate_normalized_recipe',request); RAISE EXCEPTION 'Stale recipe accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  SELECT data INTO STRICT recipe_before FROM public.household_items WHERE household_id=h AND id=rid;
  request:=jsonb_build_object('mealId',rid,'stockId',sid,'index',0,'expectedIngredients',recipe_before->'recipeIngredients');
  BEGIN PERFORM public.assign_normalized_recipe_stock(h,assign_op,request); RAISE EXCEPTION 'Direct assignment accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  result:=public.run_membership_inventory_workflow(h,mid,assign_op,'assign_normalized_recipe_stock',request);
  IF public.run_membership_inventory_workflow(h,mid,assign_op,'assign_normalized_recipe_stock',request) IS DISTINCT FROM result||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Assignment replay failed'; END IF;
  SELECT data INTO STRICT linked_recipe FROM public.household_items WHERE household_id=h AND id=rid;
  IF linked_recipe#>>'{recipeIngredients,0,productId}' IS DISTINCT FROM pid
    OR linked_recipe#>>'{recipeIngredients,0,productEan}' IS DISTINCT FROM '1234' THEN RAISE EXCEPTION 'Scoped assignment mismatch'; END IF;
  -- Measured spoon evidence must use the same scoped editor, preserve
  -- the linked recipe and never allow a direct or stale write.
  request:=jsonb_build_object('id',pid,'expectedProduct',product_before,'expectedOffer',NULL,
    'product',product_before||'{"recipeSpoonGrams":{"el":15.5,"elHeaped":20}}'::jsonb,'offer',NULL);
  BEGIN PERFORM public.mutate_normalized_catalog_offer(h,spoon_op,request); RAISE EXCEPTION 'Direct spoon edit accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  result:=public.run_membership_inventory_workflow(h,mid,spoon_op,'mutate_normalized_catalog_offer',request);
  IF public.run_membership_inventory_workflow(h,mid,spoon_op,'mutate_normalized_catalog_offer',request) IS DISTINCT FROM result||'{"replayed":true}'::jsonb
    OR (SELECT data FROM public.household_items WHERE household_id=h AND id=pid) IS DISTINCT FROM request->'product'
    OR (SELECT data FROM public.household_items WHERE household_id=h AND id=rid) IS DISTINCT FROM linked_recipe THEN
    RAISE EXCEPTION 'Scoped spoon edit changed unexpected data'; END IF;
  BEGIN PERFORM public.run_membership_inventory_workflow(h,mid,spoon_stale_op,'mutate_normalized_catalog_offer',request); RAISE EXCEPTION 'Stale spoon edit accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  SELECT data INTO STRICT product_before FROM public.household_items WHERE household_id=h AND id=pid;
  request:=jsonb_build_object('id',pid,'expectedProduct',product_before,'expectedOffer',NULL,
    'product',product_before||'{"ean":"9876","packUnit":"ml"}'::jsonb,'offer',NULL,
    'expectedStocks',stock_before,'expectedRecipes',jsonb_build_array(linked_recipe));
  BEGIN PERFORM public.mutate_normalized_catalog_offer(h,catalog_op,request); RAISE EXCEPTION 'Direct product edit accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  result:=public.run_membership_inventory_workflow(h,mid,catalog_op,'mutate_normalized_catalog_offer',request);
  IF public.run_membership_inventory_workflow(h,mid,catalog_op,'mutate_normalized_catalog_offer',request) IS DISTINCT FROM result||'{"replayed":true}'::jsonb
    OR (SELECT data FROM public.household_items WHERE household_id=h AND id=pid) IS DISTINCT FROM request->'product'
    OR (SELECT data FROM public.household_items WHERE household_id=h AND id=rid)
      IS DISTINCT FROM jsonb_set(linked_recipe,'{recipeIngredients,0,productEan}','"9876"') THEN
    RAISE EXCEPTION 'Scoped catalog correction/replay changed unexpected data'; END IF;
  BEGIN PERFORM public.mutate_normalized_catalog_offer(h,catalog_op,request); RAISE EXCEPTION 'Direct replay accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SELECT jsonb_agg(data ORDER BY id COLLATE "C") INTO stock_after FROM public.household_items WHERE household_id=h AND kind='stock';
  SELECT jsonb_agg(data ORDER BY id COLLATE "C") INTO history_after FROM public.household_items WHERE household_id=h AND kind IN ('log','purchase');
  IF stock_after IS DISTINCT FROM stock_before OR history_after IS DISTINCT FROM history_before THEN
    RAISE EXCEPTION 'Metadata changed stock or historic records'; END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.inventory_operations WHERE household_id=h)<>operation_count+4
    OR (SELECT count(*) FROM squiroo_mutation.operation_memberships WHERE household_id=h)<>4
    OR EXISTS(SELECT 1 FROM squiroo_mutation.operation_memberships WHERE operation_id IN (rejected_op,spoon_stale_op))
    OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes)
    OR EXISTS(SELECT 1 FROM public.household_storage_v2_transactions) THEN RAISE EXCEPTION 'Unexpected scope or receipt residue'; END IF;
END $test$;
ROLLBACK;
SELECT 'PASS: strict recipe/catalog boundary inactive, exact route ACL, guarded recipe edit, assignment, product correction, replay and rollback';
