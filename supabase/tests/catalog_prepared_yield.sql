-- #406: authenticated synthetic V2 catalog fixture; rollback all rows.
BEGIN;
DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid(); outsider_id uuid:=gen_random_uuid(); hid uuid;
  loc text; pid text; op uuid:=gen_random_uuid();
  old_product jsonb; weighted jsonb; edited jsonb; request jsonb; result jsonb;
  invalid jsonb; before_rows jsonb; price_offer jsonb;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) THEN RAISE EXCEPTION 'Use empty isolated test database'; END IF;
  INSERT INTO auth.users(id,aud,role,email) VALUES
    (owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
    (outsider_id,'authenticated','authenticated',outsider_id||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  hid:=public.create_normalized_household('Fictional 406 prepared yield');
  loc:=public.manage_normalized_pantry_location(hid,gen_random_uuid(),'{"mode":"create","name":"Fixture pantry"}')->>'locationId';
  result:=public.create_normalized_manual_stock(hid,gen_random_uuid(),jsonb_build_object(
    'name','Fixture onions','ean','','locationId',loc,'freezerLayoutId',NULL,'freezerBoxId',NULL,
    'stockUnit','packages','packSize',750,'packUnit','g','closed',2,'opened',1,
    'openedRemaining',500,'remainingEstimated',true,'min',0,'expiry',''));
  pid:=result->>'productId';
  SELECT data INTO old_product FROM public.household_items WHERE household_id=hid AND id=pid;
  SELECT jsonb_agg(data ORDER BY id COLLATE "C") INTO before_rows FROM public.household_items
    WHERE household_id=hid AND kind IN ('stock','log','purchase','meal','shopping');
  weighted:=old_product||'{"preparedYield":{"grams":750,"liters":37.5}}'::jsonb;
  request:=jsonb_build_object('id',pid,'expectedProduct',old_product,'expectedOffer',NULL,'product',weighted,'offer',NULL);
  FOR invalid IN SELECT value FROM jsonb_array_elements('[0,-1,"100",true,{},[],{"grams":750,"liters":0},{"grams":750,"liters":-1},{"grams":750,"liters":"37.5"},{"grams":750,"liters":9007199254740992},{"grams":500,"liters":25},{"grams":750,"liters":37.5,"extra":1}]') LOOP
    BEGIN
      PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),jsonb_set(request,'{product,preparedYield}',invalid));
      RAISE EXCEPTION 'Invalid prepared yield accepted: %',invalid;
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  END LOOP;
  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Outsider changed prepared yield';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id=pid) IS DISTINCT FROM old_product THEN
    RAISE EXCEPTION 'Failed yield edits wrote data';
  END IF;
  result:=public.mutate_normalized_catalog_offer(hid,op,request);
  IF public.mutate_normalized_catalog_offer(hid,op,request) IS DISTINCT FROM result||'{"replayed":true}'::jsonb OR
    (SELECT data FROM public.household_items WHERE household_id=hid AND id=pid) IS DISTINCT FROM weighted THEN
    RAISE EXCEPTION 'Prepared yield edit or replay failed';
  END IF;
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Stale product accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  -- An omitted field cannot silently remove previously stored yield.
  edited:=weighted||'{"name":"Fixture yellow onions"}'::jsonb;
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request||jsonb_build_object(
    'expectedProduct',weighted,'product',edited-'preparedYield'));
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id=pid) IS DISTINCT FROM edited THEN
    RAISE EXCEPTION 'Omitted yield did not preserve metadata';
  END IF;
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request||jsonb_build_object(
    'expectedProduct',edited,'product',edited||'{"preparedYield":null}'::jsonb));
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id=pid) IS DISTINCT FROM edited||'{"preparedYield":null}'::jsonb
    OR (SELECT jsonb_agg(data ORDER BY id COLLATE "C") FROM public.household_items
      WHERE household_id=hid AND kind IN ('stock','log','purchase','meal','shopping')) IS DISTINCT FROM before_rows
    OR EXISTS(SELECT 1 FROM public.normalized_catalog_offers WHERE household_id=hid AND product_id=pid) THEN
    RAISE EXCEPTION 'Clearing yield altered stock/history or invented price';
  END IF;
  -- Existing tracked prices, including observed quotes and retailer, must
  -- remain exact when an average is subsequently edited or cleared.
  edited:=edited||'{"preparedYield":null}'::jsonb;
  weighted:=edited||'{"preparedYield":{"grams":750,"liters":40}}'::jsonb;
  price_offer:=jsonb_build_object('usualCents',179,'targetCents',140,'usualRetailer','Rewe','observations',
    jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'date','2026-12-29','shop','Fixture market',
      'amountCents',149,'size',750,'unit','g')));
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),jsonb_build_object(
    'id',pid,'expectedProduct',edited,'expectedOffer',NULL,'product',weighted,'offer',price_offer));
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),jsonb_build_object(
    'id',pid,'expectedProduct',weighted,'expectedOffer',price_offer,'product',edited,'offer',price_offer));
  IF (SELECT data FROM public.normalized_catalog_offers WHERE household_id=hid AND product_id=pid) IS DISTINCT FROM price_offer
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=pid) IS DISTINCT FROM edited
    OR (SELECT jsonb_agg(data ORDER BY id COLLATE "C") FROM public.household_items
      WHERE household_id=hid AND kind IN ('stock','log','purchase','meal','shopping')) IS DISTINCT FROM before_rows THEN
    RAISE EXCEPTION 'Clearing yield altered tracked metadata, price or inventory history';
  END IF;
  RAISE NOTICE 'PASS: catalog prepared yield set/preserve/clear, stale and invalid writes denied; stock/history unchanged';
END
$test$;
ROLLBACK;

SELECT 'PASS: catalog prepared yield set/preserve/clear, stale and invalid writes denied; stock/history unchanged';
