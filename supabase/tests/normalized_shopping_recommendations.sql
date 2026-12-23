-- Fictional rolled-back v2 fixture; no production data.
BEGIN;
DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid();
  peer_id uuid:=gen_random_uuid();
  outsider_id uuid:=gen_random_uuid();
  hid uuid;
  invite text;
  pid text:='product-'||gen_random_uuid();
  retailer_id text:='retailer-'||gen_random_uuid();
  obs_id uuid:=gen_random_uuid();
  operation_id uuid:=gen_random_uuid();
  item_id text;
  current_date_berlin date:=(now() AT TIME ZONE 'Europe/Berlin')::date;
  product jsonb;
  prices jsonb;
  item jsonb;
  advice jsonb;
  entry jsonb;
  payload jsonb;
  receipt jsonb;
  peer_item jsonb;
  purchase jsonb;
  loc text;
BEGIN
  INSERT INTO auth.users(id,aud,role,email)
    SELECT u,'authenticated','authenticated',u||'@example.invalid'
    FROM unnest(ARRAY[owner_id,peer_id,outsider_id]) u;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  hid:=public.create_normalized_household('Fixture optimizer');
  SELECT join_code INTO STRICT invite FROM public.households WHERE id=hid;
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  PERFORM public.join_household(invite);
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  product:=jsonb_build_object('id',pid,'name','Fixture optimizer rice','ean','','categoryId',NULL,
    'defaultLocationId',NULL,'stockUnit','packages','packSize',500,'packUnit','g');
  prices:=jsonb_build_object('usualCents',300,'targetCents',150,'observations',
    jsonb_build_array(jsonb_build_object('id',obs_id,'date',current_date_berlin,'shop','Fixture market',
      'amountCents',100,'size',500,'unit','g')));
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),jsonb_build_object(
    'id',pid,'expectedProduct',NULL,'expectedOffer',NULL,'product',product,'offer',prices));
  item_id:=public.add_normalized_manual_shopping_item(hid,gen_random_uuid(),jsonb_build_object('name','Fixture optimizer rice'))->>'shoppingId';
  SELECT data INTO STRICT item FROM public.household_items WHERE household_id=hid AND id=item_id;
  advice:=jsonb_build_object('shopping',item,'productId',pid,'productName',product->>'name',
    'shop','Fixture market','referenceId',obs_id,'purchaseId',NULL,'observedOn',current_date_berlin,'source','catalog',
    'packageSize',500,'unit','g','packages',1,'amount',500,'excess',0,'required',500,'assumedPackages',true,'estimatedCents',100);
  entry:=jsonb_build_object('id',item_id,'expected',item,'expectedPlan',NULL,'plan',advice);
  payload:=jsonb_build_object('entries',jsonb_build_array(entry));

  BEGIN
    PERFORM public.set_normalized_shopping_recommendations(hid,gen_random_uuid(),jsonb_build_object('entries',
      jsonb_build_array(entry,entry)));
    RAISE EXCEPTION 'Duplicate recommendation IDs accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  IF EXISTS(SELECT 1 FROM public.normalized_shopping_recommendations WHERE household_id=hid) THEN
    RAISE EXCEPTION 'Invalid batch wrote partial recommendations';
  END IF;
  BEGIN
    PERFORM public.set_normalized_shopping_recommendations(hid,gen_random_uuid(),
      jsonb_set(payload,'{entries,0,plan,estimatedCents}','0'::jsonb));
    RAISE EXCEPTION 'Fabricated zero price accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  receipt:=public.set_normalized_shopping_recommendations(hid,operation_id,payload);
  IF receipt->>'recommendationCount'<>'1' OR public.set_normalized_shopping_recommendations(hid,operation_id,payload)
    IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb
    OR (SELECT data FROM public.normalized_shopping_recommendations WHERE household_id=hid AND shopping_id=item_id) IS DISTINCT FROM advice
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=item_id) IS DISTINCT FROM item
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND kind IN ('purchase','stock','log')) THEN
    RAISE EXCEPTION 'Recommendation not saved exactly once without stock or expense';
  END IF;

  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  IF EXISTS(SELECT 1 FROM public.normalized_shopping_recommendations WHERE household_id=hid) THEN
    RAISE EXCEPTION 'Outsider read recommendation';
  END IF;
  BEGIN
    PERFORM public.set_normalized_shopping_recommendations(hid,gen_random_uuid(),payload);
    RAISE EXCEPTION 'Outsider changed recommendation';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  IF (SELECT data FROM public.normalized_shopping_recommendations WHERE household_id=hid AND shopping_id=item_id) IS DISTINCT FROM advice THEN
    RAISE EXCEPTION 'Peer cannot read advice';
  END IF;
  BEGIN
    UPDATE public.normalized_shopping_recommendations SET data='{}'::jsonb WHERE household_id=hid;
    RAISE EXCEPTION 'Direct write bypassed authorization';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM public.edit_normalized_manual_shopping_item(hid,gen_random_uuid(),jsonb_build_object(
    'id',item_id,'expected',item,'name',item->>'name','qty',2));
  BEGIN
    PERFORM public.set_normalized_shopping_recommendations(hid,gen_random_uuid(),payload);
    RAISE EXCEPTION 'Stale shopping update accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  SELECT data INTO STRICT peer_item FROM public.household_items WHERE household_id=hid AND id=item_id;
  -- Remove only advisory note after refreshing the shopping snapshot.
  PERFORM public.set_normalized_shopping_recommendations(hid,gen_random_uuid(),jsonb_build_object('entries',
    jsonb_build_array(jsonb_build_object('id',item_id,'expected',peer_item,'expectedPlan',advice,'plan',NULL))));
  IF EXISTS(SELECT 1 FROM public.normalized_shopping_recommendations WHERE household_id=hid)
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=item_id) IS DISTINCT FROM peer_item THEN
    RAISE EXCEPTION 'Removing advice altered shopping';
  END IF;

  -- Verify receipt-derived price with package-count division, followed by
  -- a voided expense. A synthetic fixture is inserted under the normal
  -- storage gate; no purchase is generated by a recommendation.
  SELECT id INTO STRICT loc FROM public.household_items WHERE household_id=hid AND kind='location' AND data->>'type'='cabinet';
  purchase:=jsonb_build_object('id','fixture-purchase','date',current_date_berlin,'store','Fixture retailer',
    'description','Fictional optimizer receipt','currency','EUR','totalCents',301,'couponCents',0,'retailerId',retailer_id,
    'lines',jsonb_build_array(jsonb_build_object('id','fixture-line','description','Fixture optimizer rice',
      'productId',pid,'locationId',loc,'packSize',500,'packUnit','g','packageCount',3,'amountCents',301,'onOffer',false)));
  RESET ROLE;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,retailer_id,'retailer',jsonb_build_object('id',retailer_id,'name','Fixture retailer','aliases',jsonb_build_array('Fixture retailer'))),
    (hid,purchase->>'id','purchase',purchase);
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;
  SET LOCAL ROLE authenticated;
  advice:=advice||jsonb_build_object('shopping',peer_item,'shop',purchase->>'store','referenceId','fixture-line',
    'purchaseId',purchase->>'id','source','purchase','packages',2,'amount',1000,'required',1000,'estimatedCents',201);
  payload:=jsonb_build_object('entries',jsonb_build_array(jsonb_build_object('id',item_id,'expected',peer_item,'expectedPlan',NULL,'plan',advice)));
  PERFORM public.set_normalized_shopping_recommendations(hid,gen_random_uuid(),payload);
  PERFORM public.void_normalized_expense(hid,gen_random_uuid(),jsonb_build_object(
    'id',purchase->>'id','expected',purchase,'stockAdjustments','[]'::jsonb));
  BEGIN
    PERFORM public.set_normalized_shopping_recommendations(hid,gen_random_uuid(),
      jsonb_set(payload,'{entries,0,expectedPlan}',advice));
    RAISE EXCEPTION 'Voided price accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  PERFORM public.delete_normalized_manual_shopping_item(hid,gen_random_uuid(),jsonb_build_object('id',item_id,'expected',peer_item));
  IF EXISTS(SELECT 1 FROM public.normalized_shopping_recommendations WHERE household_id=hid) THEN
    RAISE EXCEPTION 'Deleting a shopping entry left advice behind';
  END IF;
  RESET ROLE;
  RAISE NOTICE 'PASS: v2 shopping recommendations, replay, RLS, atomic stale guards, historical source verification and cascade';
END;
$test$;
ROLLBACK;

SELECT 'PASS: v2 shopping recommendations, replay, RLS, stale guards and historical sources (fixtures rolled back)' AS result;
