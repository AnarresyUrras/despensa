-- Only empty disposable stacks; fictional records roll back.
BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); h uuid; mid uuid; loc text; stock jsonb; sid text; hidden_sid text;
  pid text:='product-'||gen_random_uuid(); promo_pid text:='product-'||gen_random_uuid(); promo_id uuid:=gen_random_uuid(); obs_id uuid:=gen_random_uuid();
  today date:=(statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  shop_item text; restock_item text; request jsonb; receipt jsonb; item jsonb; advice jsonb; rule jsonb; legacy_req jsonb;
  names text[]:=ARRAY['add_normalized_recipe_shortages','add_promotion_to_shopping','set_normalized_shopping_recommendations',
    'set_normalized_shopping_suggestion_visibility','add_normalized_restock_shopping_item','mutate_normalized_restock_shopping_item'];
  ops uuid[]:=ARRAY[gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid()];
  requests jsonb[]:=ARRAY[]::jsonb[]; name text; op uuid; i integer; pre_stock jsonb; operation_count bigint;
  legacy_op uuid:=gen_random_uuid(); bad_op uuid:=gen_random_uuid();
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) OR EXISTS(SELECT 1 FROM auth.users)
    OR EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes) OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes) THEN
    RAISE EXCEPTION 'Empty disposable stack required'; END IF;
  INSERT INTO auth.users(id,aud,role,email) VALUES(actor,'authenticated','authenticated',actor||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  SET LOCAL ROLE authenticated;
  h:=public.create_normalized_household('Fictional strict shopping');
  SELECT id INTO STRICT loc FROM public.household_items WHERE household_id=h AND kind='location' AND data->>'type'='cabinet';
  stock:=public.create_normalized_manual_stock(h,gen_random_uuid(),jsonb_build_object('name','Fixture restock beans','ean','','locationId',loc,
    'freezerLayoutId',NULL,'freezerBoxId',NULL,'stockUnit','cans','packSize',400,'packUnit','g','closed',3,'opened',0,
    'openedRemaining',NULL,'remainingEstimated',false,'min',1,'expiry',''));
  sid:=stock->>'stockId';
  rule:=public.save_inventory_consumption_rule_checked(h,sid,'cans',NULL,jsonb_build_object('startDate',(today-3)::text,'quantity',2,
    'interval',1,'intervalUnit','day','minimumStock',7,'enabled',true,'notificationsEnabled',true));
  stock:=public.create_normalized_manual_stock(h,gen_random_uuid(),jsonb_build_object('name','Fixture hidden oats','ean','','locationId',loc,
    'freezerLayoutId',NULL,'freezerBoxId',NULL,'stockUnit','packages','packSize',400,'packUnit','g','closed',1,'opened',0,
    'openedRemaining',NULL,'remainingEstimated',false,'min',4,'expiry',''));
  hidden_sid:=stock->>'stockId';
  PERFORM public.mutate_normalized_catalog_offer(h,gen_random_uuid(),jsonb_build_object('id',pid,'expectedProduct',NULL,'expectedOffer',NULL,
    'product',jsonb_build_object('id',pid,'name','Fixture optimizer rice','ean','','categoryId',NULL,'defaultLocationId',NULL,'stockUnit','packages','packSize',500,'packUnit','g'),
    'offer',jsonb_build_object('usualCents',300,'targetCents',150,'observations',jsonb_build_array(jsonb_build_object('id',obs_id,'date',today,'shop','Fixture market',
      'amountCents',100,'size',500,'unit','g')))));
  shop_item:=public.add_normalized_manual_shopping_item(h,gen_random_uuid(),jsonb_build_object('name','Fixture optimizer rice'))->>'shoppingId';
  PERFORM public.mutate_normalized_catalog_offer(h,gen_random_uuid(),jsonb_build_object('id',promo_pid,'expectedProduct',NULL,'expectedOffer',NULL,
    'product',jsonb_build_object('id',promo_pid,'name','Fixture promo pears','ean','','categoryId',NULL,'defaultLocationId',NULL,'stockUnit','packages','packSize',500,'packUnit','g'),
    'offer','{"usualCents":300,"targetCents":150,"observations":[]}'::jsonb));
  PERFORM public.save_active_promotion(h,promo_id,0,jsonb_build_object('productId',promo_pid,'shop','Fixture market','date',today,'amountCents',100,
    'size',500,'unit','g','validFrom',today,'validUntil',today+5,'source','Fictional flyer','active',true));
  legacy_req:=jsonb_build_object('entries',jsonb_build_array(jsonb_build_object('id','physical-manual:["legacy beans","g"]',
    'name','Legacy beans','qty',100,'unit','g','expected',NULL)));
  PERFORM public.add_normalized_recipe_shortages(h,legacy_op,legacy_req);
  SELECT jsonb_agg(data ORDER BY id COLLATE "C") INTO pre_stock FROM public.household_items WHERE household_id=h AND kind='stock';
  RESET ROLE;
  SELECT membership_id INTO STRICT mid FROM public.household_members WHERE household_id=h AND user_id=actor;
  SELECT count(*) INTO operation_count FROM public.inventory_operations WHERE household_id=h;
  INSERT INTO squiroo_mutation.strict_stock_homes VALUES(h);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.run_membership_inventory_workflow(h,mid,legacy_op,names[1],legacy_req);
    RAISE EXCEPTION 'Legacy shopping receipt adopted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  FOR i IN 1..array_length(names,1) LOOP
    name:=names[i]; op:=ops[i];
    IF i=1 THEN
      request:=jsonb_build_object('entries',jsonb_build_array(jsonb_build_object('id','physical-manual:["fixture lentils","g"]',
        'name','Fixture lentils','qty',200,'unit','g','expected',NULL)));
    ELSIF i=2 THEN request:=jsonb_build_object('id',promo_id,'revision',1,'packages',2);
    ELSIF i=3 THEN
      SELECT data INTO STRICT item FROM public.household_items WHERE household_id=h AND id=shop_item;
      advice:=jsonb_build_object('shopping',item,'productId',pid,'productName','Fixture optimizer rice','shop','Fixture market','referenceId',obs_id,
        'purchaseId',NULL,'observedOn',today,'source','catalog','packageSize',500,'unit','g','packages',1,'amount',500,'excess',0,
        'required',500,'assumedPackages',true,'estimatedCents',100);
      request:=jsonb_build_object('entries',jsonb_build_array(jsonb_build_object('id',shop_item,'expected',item,'expectedPlan',NULL,'plan',advice)));
    ELSIF i=4 THEN request:=jsonb_build_object('id','auto:'||hidden_sid,'hidden',true,'name','Fixture hidden oats','qty',3);
    ELSIF i=5 THEN request:=jsonb_build_object('stockId',sid,'revision',rule->>'revision');
    ELSE
      SELECT data INTO STRICT item FROM public.household_items WHERE household_id=h AND id=restock_item;
      request:=jsonb_build_object('mode','check','shopping',item,'expectedCheck',NULL,'checked',true);
    END IF;
    requests:=array_append(requests,request);
    BEGIN EXECUTE format('SELECT public.%I($1,$2,$3)',name) USING h,op,request; RAISE EXCEPTION 'Direct shopping route accepted: %',name;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    IF i=5 THEN
      BEGIN PERFORM public.add_restock_shopping_item(h,op,request); RAISE EXCEPTION 'Legacy restock bypassed strict scope';
      EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END IF;
    receipt:=public.run_membership_inventory_workflow(h,mid,op,name,request);
    IF receipt->>'action' IS DISTINCT FROM name OR public.run_membership_inventory_workflow(h,mid,op,name,request) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN
      RAISE EXCEPTION 'Shopping replay mismatch: %',name; END IF;
    BEGIN EXECUTE format('SELECT public.%I($1,$2,$3)',name) USING h,op,request; RAISE EXCEPTION 'Direct shopping replay accepted: %',name;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    IF i=5 THEN
      restock_item:='restock:'||op;
      IF receipt->>'status' IS DISTINCT FROM 'added' OR NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=h AND id=restock_item) THEN
        RAISE EXCEPTION 'Restock request not added'; END IF;
      BEGIN PERFORM public.add_restock_shopping_item(h,op,request); RAISE EXCEPTION 'Legacy restock adopted receipt';
      EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    ELSIF i=6 AND receipt->'checked' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Restock check failed';
    ELSIF i=4 AND receipt->'hidden' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Suggestion hide failed';
    ELSIF i=3 AND receipt->'recommendationCount' IS DISTINCT FROM '1'::jsonb THEN RAISE EXCEPTION 'Recommendation not saved';
    ELSIF i=2 AND receipt->>'shoppingId' IS NULL THEN RAISE EXCEPTION 'Promotion not added'; END IF;
  END LOOP;
  BEGIN PERFORM public.run_membership_inventory_workflow(h,mid,bad_op,names[6],requests[6]);
    RAISE EXCEPTION 'Stale restock check accepted'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  IF (SELECT jsonb_agg(data ORDER BY id COLLATE "C") FROM public.household_items WHERE household_id=h AND kind='stock') IS DISTINCT FROM pre_stock
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=h AND kind='purchase') THEN RAISE EXCEPTION 'Shopping changed stock or expenses'; END IF;
  RESET ROLE;
  IF NOT EXISTS(SELECT 1 FROM public.normalized_shopping_recommendations WHERE household_id=h AND shopping_id=shop_item AND data=advice)
    OR (SELECT count(*) FROM public.inventory_operations WHERE household_id=h)<>operation_count+6
    OR (SELECT count(*) FROM squiroo_mutation.operation_memberships WHERE household_id=h)<>6
    OR EXISTS(SELECT 1 FROM squiroo_mutation.operation_memberships WHERE operation_id IN (legacy_op,bad_op))
    OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes)
    OR EXISTS(SELECT 1 FROM public.household_storage_v2_transactions) THEN RAISE EXCEPTION 'Unexpected scope or receipt residue'; END IF;
END $test$;
ROLLBACK;
SELECT 'PASS: strict shopping shortages, promotions, recommendations, visibility, restock alias and check, replay and rollback';
