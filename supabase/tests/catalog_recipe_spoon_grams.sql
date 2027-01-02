-- Product-specific spoon weights: isolated synthetic household and rollback.
BEGIN;
DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid(); outsider_id uuid:=gen_random_uuid(); hid uuid;
  loc text; other_loc text; pid text; op uuid:=gen_random_uuid(); result jsonb;
  old_product jsonb; weighted jsonb; edited jsonb; request jsonb; invalid jsonb;
  before_rows jsonb; price_offer jsonb; purchase_request jsonb;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) OR EXISTS(SELECT 1 FROM auth.users) THEN RAISE EXCEPTION 'Use empty isolated test database'; END IF;
  INSERT INTO auth.users(id,aud,role,email) VALUES
    (owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
    (outsider_id,'authenticated','authenticated',outsider_id||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  hid:=public.create_normalized_household('Fictional spoon weights');
  loc:=public.manage_normalized_pantry_location(hid,gen_random_uuid(),'{"mode":"create","name":"Fixture pantry"}')->>'locationId';
  other_loc:=public.manage_normalized_pantry_location(hid,gen_random_uuid(),'{"mode":"create","name":"Fixture pantry B"}')->>'locationId';
  result:=public.create_normalized_manual_stock(hid,gen_random_uuid(),jsonb_build_object(
    'name','Fixture flour','ean','','locationId',loc,'freezerLayoutId',NULL,'freezerBoxId',NULL,
    'stockUnit','packages','packSize',750,'packUnit','g','closed',2,'opened',1,
    'openedRemaining',500,'remainingEstimated',true,'min',0,'expiry',''));
  pid:=result->>'productId';
  SELECT data INTO old_product FROM public.household_items WHERE household_id=hid AND id=pid;
  -- Set unrelated metadata first so the new edit must retain it exactly.
  price_offer:='{"usualCents":179,"targetCents":140,"usualRetailer":"Rewe","observations":[]}'::jsonb;
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),jsonb_build_object('id',pid,'expectedProduct',old_product,
    'expectedOffer',NULL,'product',old_product||'{"averageItemGrams":15,"preparedYield":{"grams":750,"liters":37.5}}'::jsonb,'offer',price_offer));
  SELECT data INTO old_product FROM public.household_items WHERE household_id=hid AND id=pid;
  SELECT jsonb_agg(data ORDER BY id COLLATE "C") INTO before_rows FROM public.household_items
    WHERE household_id=hid AND kind IN ('stock','log','purchase','meal','shopping');
  weighted:=old_product||'{"recipeSpoonGrams":{"el":12.5,"elHeaped":20,"tl":4.3,"tlHeaped":6}}'::jsonb;
  request:=jsonb_build_object('id',pid,'expectedProduct',old_product,'expectedOffer',price_offer,'product',weighted,'offer',price_offer);
  FOR invalid IN SELECT value FROM jsonb_array_elements('[0,-1,"100",true,[],{"EL":12},{"tbsp":12},{"el":0},{"el":-1},{"el":"12"},{"el":true},{"el":null},{"el":[]},{"el":{}},{"tlHeaped":9007199254740992},{"el":12,"extra":1}]') LOOP
    BEGIN
      PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),jsonb_set(request,'{product,recipeSpoonGrams}',invalid));
      RAISE EXCEPTION 'Invalid recipe spoon weights accepted: %',invalid;
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  END LOOP;
  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Outsider changed recipe spoon weights';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id=pid) IS DISTINCT FROM old_product THEN RAISE EXCEPTION 'Rejected write modified product'; END IF;
  result:=public.mutate_normalized_catalog_offer(hid,op,request);
  IF public.mutate_normalized_catalog_offer(hid,op,request) IS DISTINCT FROM result||'{"replayed":true}'::jsonb
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=pid) IS DISTINCT FROM weighted THEN
    RAISE EXCEPTION 'Spoon weight edit or replay failed'; END IF;
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Stale product accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  edited:=weighted||'{"name":"Fixture plain flour"}'::jsonb;
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request||jsonb_build_object('expectedProduct',weighted,'product',edited-'recipeSpoonGrams'));
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id=pid) IS DISTINCT FROM edited THEN
    RAISE EXCEPTION 'Omitted spoon field did not preserve metadata'; END IF;
  -- Partial set replaces the object, and the two explicit empty forms clear it.
  weighted:=edited||'{"recipeSpoonGrams":{"elHeaped":16}}'::jsonb;
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request||jsonb_build_object('expectedProduct',edited,'product',weighted));
  edited:=weighted||'{"recipeSpoonGrams":null}'::jsonb;
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request||jsonb_build_object('expectedProduct',weighted,'product',edited));
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id=pid) IS DISTINCT FROM edited THEN RAISE EXCEPTION 'Null clear failed'; END IF;
  weighted:=edited||'{"recipeSpoonGrams":{}}'::jsonb;
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request||jsonb_build_object('expectedProduct',edited,'product',weighted));
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id=pid) IS DISTINCT FROM weighted
    OR (SELECT data FROM public.normalized_catalog_offers WHERE household_id=hid AND product_id=pid) IS DISTINCT FROM price_offer
    OR (SELECT jsonb_agg(data ORDER BY id COLLATE "C") FROM public.household_items WHERE household_id=hid AND kind IN ('stock','log','purchase','meal','shopping')) IS DISTINCT FROM before_rows THEN
    RAISE EXCEPTION 'Spoon correction changed price or stock/history'; END IF;
  -- Existing stock placement and purchase registration must preserve stored
  -- product-specific spoon calibration, rather than rebuilding the product.
  edited:=weighted||'{"recipeSpoonGrams":{"el":12.5,"elHeaped":20,"tl":4.3}}'::jsonb;
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request||jsonb_build_object('expectedProduct',weighted,'product',edited));
  PERFORM public.create_existing_normalized_stock(hid,gen_random_uuid(),jsonb_build_object('productId',pid,'locationId',other_loc,
    'stockUnit','packages','packSize',750,'packUnit','g','closed',1,'opened',0,'openedRemaining',NULL,'remainingEstimated',false,'min',0,'expiry',''));
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id=pid) IS DISTINCT FROM edited THEN RAISE EXCEPTION 'Existing stock placement lost spoon metadata'; END IF;
  purchase_request:=jsonb_build_object('id',gen_random_uuid(),'date','2026-12-19','store','Fixture Market','retailerId','retailer-'||gen_random_uuid(),
    'createRetailer',true,'currency','EUR','totalCents',179,'couponCents',0,'newProducts','[]'::jsonb,
    'lines',jsonb_build_array(jsonb_build_object('id','row-1','description','Fixture flour','productId',pid,'locationId',loc,
      'packageCount',1,'packSize',750,'packUnit','g','amountCents',179,'onOffer',false,'referenceAmountCents',NULL)));
  PERFORM public.register_normalized_purchase(hid,gen_random_uuid(),purchase_request);
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id=pid) IS DISTINCT FROM edited THEN RAISE EXCEPTION 'Purchase registration lost spoon metadata'; END IF;
END $test$;
ROLLBACK;
SELECT 'PASS: recipe spoon weights, exact preservation, validation, replay, stock and purchase compatibility' AS result;
