-- #411: isolated authenticated synthetic product correction, rolled back.
BEGIN;
DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid(); outsider_id uuid:=gen_random_uuid(); hid uuid;
  loc text; pid text; other_pid text; sid text; rid text:=gen_random_uuid()::text;
  cat text:='cat-'||gen_random_uuid(); receipt jsonb; op uuid:=gen_random_uuid();
  old_product jsonb; corrected jsonb; original_meal jsonb; expected_meal jsonb;
  request jsonb; before_rows jsonb; stocks jsonb; current_rows jsonb; offer jsonb;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) THEN RAISE EXCEPTION 'Use empty isolated test database'; END IF;
  INSERT INTO auth.users(id,aud,role,email) VALUES
    (owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
    (outsider_id,'authenticated','authenticated',outsider_id||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  hid:=public.create_normalized_household('Fictional 411 full editor');
  loc:=public.manage_normalized_pantry_location(hid,gen_random_uuid(),'{"mode":"create","name":"Fixture pantry"}')->>'locationId';
  receipt:=public.create_normalized_manual_stock(hid,gen_random_uuid(),jsonb_build_object(
    'name','Fixture Kochsahne','ean','1234','locationId',loc,'freezerLayoutId',NULL,'freezerBoxId',NULL,
    'stockUnit','packages','packSize',200,'packUnit','g','closed',2,'opened',1,
    'openedRemaining',NULL,'remainingEstimated',false,'min',0,'expiry',''));
  pid:=receipt->>'productId'; sid:=receipt->>'stockId';
  receipt:=public.create_normalized_manual_stock(hid,gen_random_uuid(),jsonb_build_object(
    'name','Fixture second','ean','5678','locationId',loc,'freezerLayoutId',NULL,'freezerBoxId',NULL,
    'stockUnit','packages','packSize',500,'packUnit','g','closed',1,'opened',0,
    'openedRemaining',NULL,'remainingEstimated',false,'min',0,'expiry',''));
  other_pid:=receipt->>'productId';
  PERFORM public.mutate_normalized_recipe(hid,gen_random_uuid(),jsonb_build_object('id',rid,'expected',NULL,'changes',
      jsonb_build_object('name','Fixture recipe','recipeServings',2,'ingredients','[]'::jsonb,
        'recipeIngredients',jsonb_build_array(
          jsonb_build_object('name','cream','qty',200,'unit','ml','productId',pid,'productEan','1234'),
          jsonb_build_object('name','other','qty',100,'unit','g','productId',other_pid,'productEan','5678')))));
  PERFORM public.add_normalized_manual_shopping_item(hid,gen_random_uuid(),'{"name":"Fixture cart"}'::jsonb);
  RESET ROLE;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES(hid,cat,'category',jsonb_build_object('id',cat,'name','Fixture dairy','defaultLocationId',loc));
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;
  SET LOCAL ROLE authenticated;
  SELECT data INTO old_product FROM public.household_items WHERE household_id=hid AND id=pid;
  SELECT data INTO original_meal FROM public.household_items WHERE household_id=hid AND id=rid;
  SELECT jsonb_agg(data ORDER BY id COLLATE "C") INTO before_rows FROM public.household_items
    WHERE household_id=hid AND kind IN ('stock','log','purchase','shopping');
  SELECT jsonb_agg(data ORDER BY id COLLATE "C") INTO stocks FROM public.household_items
    WHERE household_id=hid AND kind='stock' AND data->>'productId'=pid;
  corrected:=old_product||jsonb_build_object('name','Fixture cream','ean','9876','stockUnit','cartons','packUnit','ml',
    'categoryId',cat,'defaultLocationId',loc,'usage','ingredient','averageItemGrams',20);
  expected_meal:=jsonb_set(original_meal,'{recipeIngredients,0,productEan}','"9876"'::jsonb);
  offer:='{"usualCents":149,"targetCents":120,"usualRetailer":"Rewe","observations":[]}'::jsonb;
  request:=jsonb_build_object('id',pid,'expectedProduct',old_product,'expectedOffer',NULL,'product',corrected,
    'offer',offer,'expectedStocks',stocks,'expectedRecipes',jsonb_build_array(original_meal));
  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Outsider edit accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request-'expectedRecipes');
    RAISE EXCEPTION 'Missing barcode link snapshot accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),jsonb_set(request,'{product,ean}','"5678"'));
    RAISE EXCEPTION 'Duplicate barcode accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),jsonb_set(request,'{product,name}','"  FIXTURE   SECOND "'));
    RAISE EXCEPTION 'Duplicate name accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),jsonb_set(request,'{product,categoryId}','"cat-invalid"'));
    RAISE EXCEPTION 'Invalid category accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),jsonb_set(request,'{product,stockUnit}','null'));
    RAISE EXCEPTION 'Null stock unit accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id=pid) IS DISTINCT FROM old_product
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=rid) IS DISTINCT FROM original_meal THEN
    RAISE EXCEPTION 'Failed edits wrote data'; END IF;
  receipt:=public.mutate_normalized_catalog_offer(hid,op,request);
  IF public.mutate_normalized_catalog_offer(hid,op,request) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb
    OR receipt->'records' IS DISTINCT FROM jsonb_build_array(jsonb_build_object('id',pid,'kind','product'),jsonb_build_object('id',rid,'kind','meal'))
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=pid) IS DISTINCT FROM corrected
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=rid) IS DISTINCT FROM expected_meal
    OR (SELECT data FROM public.normalized_catalog_offers WHERE household_id=hid AND product_id=pid) IS DISTINCT FROM offer THEN
    RAISE EXCEPTION 'Full correction or recipe evidence update failed'; END IF;
  SELECT jsonb_agg(data ORDER BY id COLLATE "C") INTO current_rows FROM public.household_items WHERE household_id=hid AND kind IN ('stock','log','purchase','shopping');
  IF current_rows IS DISTINCT FROM before_rows THEN RAISE EXCEPTION 'Product edit changed stock or history'; END IF;
  -- Same current product now has measured opened volume: mass correction must
  -- be rejected, even with exact authorized snapshots.
  RESET ROLE;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  UPDATE public.household_items SET data=data||'{"openedRemaining":80,"remainingEstimated":false}'::jsonb WHERE household_id=hid AND id=sid;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;
  SET LOCAL ROLE authenticated;
  SELECT jsonb_agg(data ORDER BY id COLLATE "C") INTO stocks FROM public.household_items
    WHERE household_id=hid AND kind='stock' AND data->>'productId'=pid;
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),jsonb_build_object('id',pid,'expectedProduct',corrected,
      'expectedOffer',offer,'product',corrected||'{"packUnit":"g"}','offer',offer,'expectedStocks',stocks));
    RAISE EXCEPTION 'Dimension change reinterpreted measured stock';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id=pid) IS DISTINCT FROM corrected THEN
    RAISE EXCEPTION 'Rejected dimension edit wrote data'; END IF;
  RAISE NOTICE 'PASS: full catalog edit, linked barcode evidence only, exact snapshots, identity and measured stock protected';
END
$test$;
ROLLBACK;
SELECT 'PASS: full catalog edit, linked barcode evidence only, exact snapshots, identity and measured stock protected';
