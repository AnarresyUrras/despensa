-- Only empty disposable stacks; fictional rows roll back.
BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); h uuid; mid uuid; loc text; pid text:='product-'||gen_random_uuid(); sid text; retailer text:='retailer-'||gen_random_uuid();
  purchase_id text:=gen_random_uuid()::text; shopping_id text:='physical-manual:["beans","g"]';
  purchase_request jsonb; legacy_request jsonb; correction_request jsonb; void_request jsonb; cart_request jsonb;
  original jsonb; corrected jsonb; stock_before jsonb; registered jsonb; result jsonb;
  legacy_op uuid:=gen_random_uuid(); register_op uuid:=gen_random_uuid(); cart_op uuid:=gen_random_uuid();
  correction_op uuid:=gen_random_uuid(); void_op uuid:=gen_random_uuid(); invalid_op uuid:=gen_random_uuid();
  name text; routine regprocedure; operation_count bigint; request jsonb; op uuid;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) OR EXISTS(SELECT 1 FROM auth.users)
    OR EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes) OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes) THEN
    RAISE EXCEPTION 'Empty disposable stack required'; END IF;
  FOREACH name IN ARRAY ARRAY['register_normalized_purchase','confirm_normalized_recipe_purchase','correct_normalized_purchase_packages','void_normalized_expense'] LOOP
    routine:=('public.'||name||'(uuid,uuid,jsonb)')::regprocedure;
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid=routine)
      OR NOT has_function_privilege('authenticated',routine,'EXECUTE')
      OR has_function_privilege('anon',routine,'EXECUTE') OR has_function_privilege('service_role',routine,'EXECUTE')
      OR strpos(pg_get_functiondef(routine),'require_stock_scope')=0 THEN RAISE EXCEPTION 'Unexpected route security: %',name; END IF;
  END LOOP;
  INSERT INTO auth.users(id,aud,role,email) VALUES(actor,'authenticated','authenticated',actor||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  SET LOCAL ROLE authenticated;
  h:=public.create_normalized_household('Fictional strict purchases');
  SELECT id INTO STRICT loc FROM public.household_items WHERE household_id=h AND kind='location' AND data->>'type'='cabinet';
  purchase_request:=jsonb_build_object('id',purchase_id,'date','2026-12-19','store','Fixture market','retailerId',retailer,'createRetailer',true,
    'currency','EUR','totalCents',396,'couponCents',0,'newProducts',jsonb_build_array(jsonb_build_object('id',pid,'name','Fixture beans','categoryId',NULL,'ean','','stockUnit','cans')),
    'lines',jsonb_build_array(jsonb_build_object('id','row-1','description','Fixture beans','productId',pid,'locationId',loc,
      'packageCount',4,'packSize',400,'packUnit','g','amountCents',396,'onOffer',false)));
  -- A legacy receipt can be read under original compatibility, not adopted after cutoff.
  legacy_request:=purchase_request||jsonb_build_object('id',gen_random_uuid()::text,'date','2026-12-18');
  PERFORM public.register_normalized_purchase(h,legacy_op,legacy_request);
  SELECT id INTO STRICT sid FROM public.household_items WHERE household_id=h AND kind='stock' AND data->>'productId'=pid;
  -- Version-5 shaped fictional invoice identity is bound to the operation ID.
  purchase_id:=overlay(purchase_id placing '5' from 15 for 1);
  register_op:=purchase_id::uuid;
  purchase_request:=purchase_request-'newProducts'||jsonb_build_object('id',purchase_id,'createRetailer',false,
    'invoice',jsonb_build_object('source','rewe-delivery','bonusCents',100,'cardCents',296));
  PERFORM public.add_normalized_recipe_shortages(h,gen_random_uuid(),jsonb_build_object('entries',jsonb_build_array(
    jsonb_build_object('id',shopping_id,'name','Beans','qty',2000,'unit','g','expected',NULL))));
  SELECT jsonb_build_object('shopping',data,'target',jsonb_build_object('stockId',sid,'productId',pid,'locationId',loc,'stockUnit','cans','packSize',400,'packUnit','g'),'packages',2)
    INTO STRICT cart_request FROM public.household_items WHERE household_id=h AND id=shopping_id;
  RESET ROLE;
  SELECT membership_id INTO STRICT mid FROM public.household_members WHERE household_id=h AND user_id=actor;
  SELECT count(*) INTO operation_count FROM public.inventory_operations WHERE household_id=h;
  INSERT INTO squiroo_mutation.strict_stock_homes VALUES(h);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.register_normalized_purchase(h,register_op,purchase_request); RAISE EXCEPTION 'Direct purchase accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  registered:=public.run_membership_inventory_workflow(h,mid,register_op,'register_normalized_purchase',purchase_request);
  IF registered#>>'{purchase,totalCents}' IS DISTINCT FROM '396' OR registered#>>'{stockIds,0}' IS DISTINCT FROM sid
    OR registered#>'{purchase,invoice}' IS DISTINCT FROM purchase_request->'invoice'
    OR public.run_membership_inventory_workflow(h,mid,register_op,'register_normalized_purchase',purchase_request) IS DISTINCT FROM registered THEN
    RAISE EXCEPTION 'Purchase result/replay mismatch'; END IF;
  SELECT data INTO STRICT original FROM public.household_items WHERE household_id=h AND id=purchase_id;
  SELECT data INTO STRICT stock_before FROM public.household_items WHERE household_id=h AND id=sid;
  correction_request:=jsonb_build_object('productId',pid,'purchases',jsonb_build_array(jsonb_build_object('expected',original,
    'changes',jsonb_build_array(jsonb_build_object('id','row-1','packSize',500,'packUnit','g')))));
  BEGIN PERFORM public.correct_normalized_purchase_packages(h,correction_op,correction_request); RAISE EXCEPTION 'Direct correction accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  result:=public.run_membership_inventory_workflow(h,mid,correction_op,'correct_normalized_purchase_packages',correction_request);
  corrected:=jsonb_set(original,'{lines,0,packSize}','500');
  IF (SELECT data FROM public.household_items WHERE household_id=h AND id=purchase_id) IS DISTINCT FROM corrected
    OR (SELECT data FROM public.household_items WHERE household_id=h AND id=sid) IS DISTINCT FROM stock_before
    OR public.run_membership_inventory_workflow(h,mid,correction_op,'correct_normalized_purchase_packages',correction_request) IS DISTINCT FROM result||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Historical paid amount/stock or replay changed'; END IF;
  BEGIN PERFORM public.run_membership_inventory_workflow(h,mid,invalid_op,'correct_normalized_purchase_packages',correction_request);
    RAISE EXCEPTION 'Stale correction accepted'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN PERFORM public.confirm_normalized_recipe_purchase(h,cart_op,cart_request); RAISE EXCEPTION 'Direct cart purchase accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  result:=public.run_membership_inventory_workflow(h,mid,cart_op,'confirm_normalized_recipe_purchase',cart_request);
  IF result->'remainingQuantity' IS DISTINCT FROM '1200'::jsonb OR
    (SELECT data->'closed' FROM public.household_items WHERE household_id=h AND id=sid) IS DISTINCT FROM '10'::jsonb
    OR public.run_membership_inventory_workflow(h,mid,cart_op,'confirm_normalized_recipe_purchase',cart_request) IS DISTINCT FROM result||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Cart stock or replay mismatch'; END IF;
  void_request:=jsonb_build_object('id',purchase_id,'expected',corrected,'stockAdjustments','[]'::jsonb);
  BEGIN PERFORM public.void_normalized_expense(h,void_op,void_request); RAISE EXCEPTION 'Direct expense void accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  result:=public.run_membership_inventory_workflow(h,mid,void_op,'void_normalized_expense',void_request);
  IF public.run_membership_inventory_workflow(h,mid,void_op,'void_normalized_expense',void_request) IS DISTINCT FROM result||'{"replayed":true}'::jsonb
    OR (SELECT data FROM public.household_items WHERE household_id=h AND id=purchase_id) IS DISTINCT FROM corrected
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=h AND id=sid) IS DISTINCT FROM '10'::jsonb
    THEN RAISE EXCEPTION 'Accounting-only void changed original records'; END IF;
  FOR name,op,request IN VALUES ('register_normalized_purchase',register_op,purchase_request),
    ('confirm_normalized_recipe_purchase',cart_op,cart_request),('correct_normalized_purchase_packages',correction_op,correction_request),('void_normalized_expense',void_op,void_request) LOOP
    BEGIN EXECUTE format('SELECT public.%I($1,$2,$3)',name) USING h,op,request; RAISE EXCEPTION 'Direct receipt replay accepted';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
  BEGIN PERFORM public.run_membership_inventory_workflow(h,mid,legacy_op,'register_normalized_purchase',legacy_request);
    RAISE EXCEPTION 'Legacy receipt adopted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  IF NOT EXISTS(SELECT 1 FROM public.normalized_expense_voids WHERE household_id=h AND normalized_expense_voids.purchase_id=void_request->>'id')
    OR (SELECT count(*) FROM public.inventory_operations WHERE household_id=h)<>operation_count+4
    OR (SELECT count(*) FROM squiroo_mutation.operation_memberships WHERE household_id=h)<>4
    OR EXISTS(SELECT 1 FROM squiroo_mutation.operation_memberships WHERE operation_id IN (legacy_op,invalid_op))
    OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes)
    OR EXISTS(SELECT 1 FROM public.household_storage_v2_transactions) THEN RAISE EXCEPTION 'Unexpected scope or receipt residue'; END IF;
END $test$;
ROLLBACK;
SELECT 'PASS: strict purchase/expense routes, exact purchase, correction, cart, void, replay and rollback';
