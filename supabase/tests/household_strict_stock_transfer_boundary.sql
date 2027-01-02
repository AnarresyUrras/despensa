-- Disposable empty stack only; all fictional rows roll back.
BEGIN;
DO $acl$
DECLARE r text; f text; p regprocedure; c text;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) OR EXISTS(SELECT 1 FROM auth.users)
    OR EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes) OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes) THEN
    RAISE EXCEPTION 'Empty disposable stack required';
  END IF;
  FOREACH f IN ARRAY ARRAY['strict_stock_homes','stock_scopes'] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=('squiroo_mutation.'||f)::regclass) THEN
      RAISE EXCEPTION 'RLS missing for private scope state';
    END IF;
    FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
      IF has_table_privilege(r,'squiroo_mutation.'||f,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION 'Private scope table exposed';
      END IF;
    END LOOP;
  END LOOP;
  SELECT pg_get_constraintdef(oid) INTO STRICT c FROM pg_constraint
    WHERE conrelid='squiroo_mutation.stock_scopes'::regclass AND conname='stock_scopes_workflow_check' AND convalidated;
  IF c IS DISTINCT FROM $check$CHECK ((workflow = ANY (ARRAY['create_normalized_manual_stock'::text, 'create_existing_normalized_stock'::text, 'edit_normalized_stock'::text, 'delete_normalized_stock'::text, 'adjust_normalized_closed_stock'::text, 'move_normalized_pantry_stock'::text, 'move_normalized_stock_to_freezer'::text, 'assign_normalized_recipe_stock'::text, 'mutate_normalized_recipe'::text, 'mutate_normalized_catalog_offer'::text, 'register_normalized_purchase'::text, 'confirm_normalized_recipe_purchase'::text, 'correct_normalized_purchase_packages'::text, 'void_normalized_expense'::text, 'create_normalized_freezer_batch'::text, 'adjust_normalized_freezer_portion'::text, 'transfer_normalized_freezer_portions'::text, 'edit_normalized_freezer_ingredient'::text, 'clear_normalized_freezer_batch'::text, 'mutate_normalized_freezer_layout'::text, 'set_normalized_cooking_slot'::text, 'set_normalized_dated_meal_plan'::text, 'complete_normalized_dated_meal_plan'::text, 'clear_normalized_meal_plan_history'::text, 'complete_normalized_cooking'::text, 'recook_normalized_meal'::text, 'add_normalized_recipe_shortages'::text, 'add_promotion_to_shopping'::text, 'set_normalized_shopping_recommendations'::text, 'set_normalized_shopping_suggestion_visibility'::text, 'mutate_normalized_restock_shopping_item'::text, 'add_normalized_restock_shopping_item'::text, 'manage_normalized_pantry_location'::text, 'rename_normalized_pantry_location'::text, 'save_normalized_kitchen_layout'::text, 'save_normalized_kitchen_layout_with_locations'::text])))$check$ THEN
    RAISE EXCEPTION 'Unexpected transfer scope constraint';
  END IF;
  FOREACH f IN ARRAY ARRAY['move_normalized_pantry_stock','move_normalized_stock_to_freezer'] LOOP
    p:=('public.'||f||'(uuid,uuid,jsonb)')::regprocedure;
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid=p)
      OR NOT has_function_privilege('authenticated',p,'EXECUTE') OR has_function_privilege('anon',p,'EXECUTE')
      OR has_function_privilege('service_role',p,'EXECUTE') OR strpos(pg_get_functiondef(p),'require_stock_scope')=0 THEN
      RAISE EXCEPTION 'Placement source or permissions wrong: %',f;
    END IF;
  END LOOP;
  IF (SELECT prosecdef FROM pg_proc WHERE oid='public.run_membership_inventory_workflow(uuid,uuid,uuid,text,jsonb)'::regprocedure)
    OR NOT (SELECT prosecdef FROM pg_proc WHERE oid='squiroo_mutation.run_stock_scope(uuid,uuid,uuid,text,jsonb)'::regprocedure)
    OR has_function_privilege('authenticated','squiroo_mutation.require_stock_scope(uuid,uuid,text)','EXECUTE')
    OR has_function_privilege('anon','squiroo_mutation.run_stock_scope(uuid,uuid,uuid,text,jsonb)','EXECUTE')
    OR has_function_privilege('service_role','squiroo_mutation.run_stock_scope(uuid,uuid,uuid,text,jsonb)','EXECUTE')
    OR NOT has_function_privilege('authenticated','squiroo_mutation.run_stock_scope(uuid,uuid,uuid,text,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected transfer gateway privilege';
  END IF;
END $acl$;

DO $placements$
DECLARE
  actor uuid:=gen_random_uuid(); h uuid; mid uuid;
  pantry text; fridge text; layout_id text:='freezer-layout:'||gen_random_uuid(); box_id text:='freezer-box:'||gen_random_uuid();
  p1 text; p2 text; s1 text; s2 text; dest text;
  pack jsonb:='{"stockUnit":"packages","packSize":400,"packUnit":"g","closed":3,"opened":2,"openedRemaining":500,"remainingEstimated":true,"min":0,"expiry":""}';
  source_obs jsonb; pantry_payload jsonb; freezer_payload jsonb; original_freezer jsonb;
  product_before jsonb; freezer_product_before jsonb; receipt jsonb; replay jsonb;
  pantry_op uuid:=gen_random_uuid(); freezer_op uuid:=gen_random_uuid(); stale_op uuid:=gen_random_uuid(); invalid_op uuid:=gen_random_uuid();
  before_count bigint;
BEGIN
  INSERT INTO auth.users(id,aud,role,email) VALUES(actor,'authenticated','authenticated',actor||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  SET LOCAL ROLE authenticated;
  h:=public.create_normalized_household('Fictional strict transfer');
  SELECT id INTO STRICT pantry FROM public.household_items WHERE household_id=h AND kind='location' AND data->>'type'='cabinet';
  SELECT id INTO STRICT fridge FROM public.household_items WHERE household_id=h AND kind='location' AND data->>'type'='refrigerator';
  PERFORM public.mutate_normalized_freezer_layout(h,gen_random_uuid(),jsonb_build_object('id',layout_id,'expectedLayouts','[]'::jsonb,
    'next',jsonb_build_object('id',layout_id,'name','Fictional freezer','levels',1,'rows',1,'columns',1,'compartments',
      jsonb_build_array(jsonb_build_object('id',box_id,'name','Fixture box','level',0,'row',0,'column',0)))));
  receipt:=public.create_normalized_manual_stock(h,gen_random_uuid(),pack||jsonb_build_object('name','Fictional pantry stock','ean','','locationId',pantry,'freezerLayoutId',NULL,'freezerBoxId',NULL));
  s1:=receipt->>'stockId'; p1:=receipt->>'productId';
  receipt:=public.create_normalized_manual_stock(h,gen_random_uuid(),pack||jsonb_build_object('name','Fictional freezer stock','ean','','locationId',pantry,'freezerLayoutId',NULL,'freezerBoxId',NULL));
  s2:=receipt->>'stockId'; p2:=receipt->>'productId';
  SELECT data INTO STRICT product_before FROM public.household_items WHERE household_id=h AND id=p1;
  SELECT data INTO STRICT freezer_product_before FROM public.household_items WHERE household_id=h AND id=p2;
  SELECT data INTO STRICT original_freezer FROM public.household_items WHERE household_id=h AND id=s2;
  source_obs:=pack||jsonb_build_object('name','Fictional pantry stock','productId',p1,'locationId',pantry,'freezerBoxId',NULL,'notes','');
  pantry_payload:=jsonb_build_object('stockId',s1,'expected',source_obs,'locationId',fridge,'destination',NULL,'closed',1,'opened',1,'openedRemaining',200);
  freezer_payload:=jsonb_build_object('stockId',s2,'expectedLocationId',pantry,'expectedFreezerBoxId',NULL,'freezerLayoutId',layout_id,'freezerBoxId',box_id);
  RESET ROLE;
  SELECT membership_id INTO STRICT mid FROM public.household_members WHERE household_id=h AND user_id=actor;
  SELECT count(*) INTO before_count FROM public.inventory_operations WHERE household_id=h;
  INSERT INTO squiroo_mutation.strict_stock_homes VALUES(h);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.move_normalized_pantry_stock(h,pantry_op,pantry_payload); RAISE EXCEPTION 'Direct valid pantry move accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.move_normalized_stock_to_freezer(h,freezer_op,freezer_payload); RAISE EXCEPTION 'Direct valid freezer move accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.run_membership_inventory_workflow(h,mid,invalid_op,'move_normalized_pantry_stock',pantry_payload||'{"openedRemaining":10}');
    RAISE EXCEPTION 'Invalid split accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  receipt:=public.run_membership_inventory_workflow(h,mid,pantry_op,'move_normalized_pantry_stock',pantry_payload);
  dest:=receipt->>'destinationStockId';
  replay:=public.run_membership_inventory_workflow(h,mid,pantry_op,'move_normalized_pantry_stock',pantry_payload);
  IF dest<>'stock-'||pantry_op::text OR receipt->'sourceDeleted' IS DISTINCT FROM 'false'::jsonb
    OR replay IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN RAISE EXCEPTION 'Pantry replay/identity changed'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=h AND id=s1 AND data @> '{"closed":2,"opened":1,"openedRemaining":300,"remainingEstimated":true}')
    OR NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=h AND id=dest AND data @> '{"closed":1,"opened":1,"openedRemaining":200,"remainingEstimated":true}') THEN
    RAISE EXCEPTION 'Measured stock was not conserved';
  END IF;
  BEGIN PERFORM public.run_membership_inventory_workflow(h,mid,stale_op,'move_normalized_pantry_stock',pantry_payload); RAISE EXCEPTION 'Stale transfer accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  receipt:=public.run_membership_inventory_workflow(h,mid,freezer_op,'move_normalized_stock_to_freezer',freezer_payload);
  replay:=public.run_membership_inventory_workflow(h,mid,freezer_op,'move_normalized_stock_to_freezer',freezer_payload);
  IF receipt->>'stockId' IS DISTINCT FROM s2 OR receipt->>'freezerBoxId' IS DISTINCT FROM box_id
    OR replay IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb
    OR (SELECT data FROM public.household_items WHERE household_id=h AND id=s2)
       IS DISTINCT FROM original_freezer||jsonb_build_object('locationId',receipt->>'locationId','freezerBoxId',box_id)
    OR (SELECT data FROM public.household_items WHERE household_id=h AND id=p1) IS DISTINCT FROM product_before
    OR (SELECT data FROM public.household_items WHERE household_id=h AND id=p2) IS DISTINCT FROM freezer_product_before THEN
    RAISE EXCEPTION 'Freezer placement changed quantity or product identity';
  END IF;
  BEGIN PERFORM public.move_normalized_pantry_stock(h,pantry_op,pantry_payload); RAISE EXCEPTION 'Direct pantry replay accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.move_normalized_stock_to_freezer(h,freezer_op,freezer_payload); RAISE EXCEPTION 'Direct freezer replay accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  IF (SELECT count(*) FROM public.inventory_operations WHERE household_id=h)<>before_count+2
    OR (SELECT count(*) FROM squiroo_mutation.operation_memberships WHERE household_id=h)<>2
    OR EXISTS(SELECT 1 FROM squiroo_mutation.operation_memberships WHERE operation_id IN (stale_op,invalid_op))
    OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes) OR EXISTS(SELECT 1 FROM public.household_storage_v2_transactions) THEN
    RAISE EXCEPTION 'Unexpected transfer receipt, binding or scope state';
  END IF;
END $placements$;
ROLLBACK;
SELECT 'PASS: strict transfer boundary inactive, exact route ACL, measured split, box placement, replay, rollback';
