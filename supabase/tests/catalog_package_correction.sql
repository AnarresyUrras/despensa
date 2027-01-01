-- #337 synthetic, disposable database only. All rows roll back.
BEGIN;
DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid(); outsider_id uuid:=gen_random_uuid(); hid uuid;
  loc_a text; loc_b text; pid text; pid2 text; purchase_id text:=gen_random_uuid()::text;
  retailer text:='retailer-'||gen_random_uuid(); op uuid:=gen_random_uuid();
  old_product jsonb; new_product jsonb; stocks jsonb; request jsonb; result jsonb;
  historical_purchase jsonb; before_rows jsonb; manual_offer jsonb;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) THEN RAISE EXCEPTION 'Use empty isolated test database'; END IF;
  INSERT INTO auth.users(id,aud,role,email) VALUES
    (owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
    (outsider_id,'authenticated','authenticated',outsider_id||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  hid:=public.create_normalized_household('Fictional package corrections');
  loc_a:=public.manage_normalized_pantry_location(hid,gen_random_uuid(),'{"mode":"create","name":"Fixture drinks A"}')->>'locationId';
  loc_b:=public.manage_normalized_pantry_location(hid,gen_random_uuid(),'{"mode":"create","name":"Fixture drinks B"}')->>'locationId';
  result:=public.create_normalized_manual_stock(hid,gen_random_uuid(),jsonb_build_object(
    'name','Fixture measured drink','ean','','locationId',loc_a,'freezerLayoutId',NULL,'freezerBoxId',NULL,
    'stockUnit','packages','packSize',330,'packUnit','ml','closed',3,'opened',1,
    'openedRemaining',200,'remainingEstimated',true,'min',0,'expiry',''));
  pid:=result->>'productId';
  PERFORM public.create_existing_normalized_stock(hid,gen_random_uuid(),jsonb_build_object(
    'productId',pid,'locationId',loc_b,'stockUnit','packages','packSize',330,'packUnit','ml',
    'closed',2,'opened',0,'openedRemaining',NULL,'remainingEstimated',false,'min',0,'expiry',''));
  SELECT data INTO old_product FROM public.household_items WHERE household_id=hid AND id=pid;
  SELECT jsonb_agg(data ORDER BY id COLLATE "C") INTO stocks FROM public.household_items
    WHERE household_id=hid AND kind='stock' AND data->>'productId'=pid;
  new_product:=old_product||'{"packSize":500}'::jsonb;
  request:=jsonb_build_object('id',pid,'expectedProduct',old_product,'expectedOffer',NULL,'product',new_product,'offer',NULL,'expectedStocks',stocks);
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request-'expectedStocks');
    RAISE EXCEPTION 'Unconfirmed correction accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request||'{"expectedStocks":[]}');
    RAISE EXCEPTION 'Stale or partial snapshot accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),jsonb_set(request,'{product,packSize}','100'));
    RAISE EXCEPTION 'Incompatible remainder accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),jsonb_set(request,'{product,packUnit}','"g"'));
    RAISE EXCEPTION 'Measured remainder silently reinterpreted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),jsonb_set(request,'{product,packSize}','9007199254740991'));
    RAISE EXCEPTION 'Stock capacity overflow accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Outsider changed package metadata';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id=pid) IS DISTINCT FROM old_product
    OR (SELECT jsonb_agg(data ORDER BY id COLLATE "C") FROM public.household_items WHERE household_id=hid AND kind='stock' AND data->>'productId'=pid) IS DISTINCT FROM stocks THEN
    RAISE EXCEPTION 'Failed corrections wrote data';
  END IF;
  result:=public.mutate_normalized_catalog_offer(hid,op,request);
  IF public.mutate_normalized_catalog_offer(hid,op,request) IS DISTINCT FROM result||'{"replayed":true}'::jsonb
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=pid) IS DISTINCT FROM new_product
    OR (SELECT jsonb_agg(data ORDER BY id COLLATE "C") FROM public.household_items WHERE household_id=hid AND kind='stock' AND data->>'productId'=pid) IS DISTINCT FROM stocks
    OR EXISTS(SELECT 1 FROM public.normalized_catalog_offers WHERE household_id=hid AND product_id=pid) THEN
    RAISE EXCEPTION 'Correction or replay did not preserve stock and absent price';
  END IF;
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Stale product accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,op,jsonb_set(request,'{product,packSize}','600'));
    RAISE EXCEPTION 'Changed replay accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- A price recorded for a closed item with a previously registered per-piece
  -- quantity remains exactly that historical purchase; we never fill in a
  -- historical volume or reprice it from today's master metadata.
  result:=public.create_normalized_manual_stock(hid,gen_random_uuid(),jsonb_build_object(
    'name','Fixture bottle','ean','','locationId',loc_a,'freezerLayoutId',NULL,'freezerBoxId',NULL,
    'stockUnit','packages','packSize',1,'packUnit','pieces','closed',1,'opened',0,
    'openedRemaining',NULL,'remainingEstimated',false,'min',0,'expiry',''));
  pid2:=result->>'productId';
  PERFORM public.register_normalized_purchase(hid,gen_random_uuid(),jsonb_build_object(
    'id',purchase_id,'date','2026-12-29','store','Fixture market','retailerId',retailer,
    'createRetailer',true,'currency','EUR','totalCents',299,'couponCents',0,
    'lines',jsonb_build_array(jsonb_build_object('id','row-1','description','Fixture bottle','productId',pid2,
      'locationId',loc_a,'packageCount',2,'packSize',1,'packUnit','pieces','amountCents',299,'onOffer',false))));
  SELECT data INTO historical_purchase FROM public.household_items WHERE household_id=hid AND id=purchase_id;
  SELECT data INTO old_product FROM public.household_items WHERE household_id=hid AND id=pid2;
  SELECT jsonb_agg(data ORDER BY id COLLATE "C") INTO stocks FROM public.household_items
    WHERE household_id=hid AND kind='stock' AND data->>'productId'=pid2;
  SELECT jsonb_agg(data ORDER BY id COLLATE "C") INTO before_rows FROM public.household_items
    WHERE household_id=hid AND kind IN ('stock','log','purchase');
  new_product:=old_product||'{"packSize":500,"packUnit":"ml"}'::jsonb;
  request:=jsonb_build_object('id',pid2,'expectedProduct',old_product,'expectedOffer',NULL,'product',new_product,'offer',NULL,'expectedStocks',stocks);
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request);
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id=pid2) IS DISTINCT FROM new_product
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=purchase_id) IS DISTINCT FROM historical_purchase
    OR (SELECT jsonb_agg(data ORDER BY id COLLATE "C") FROM public.household_items WHERE household_id=hid AND kind IN ('stock','log','purchase')) IS DISTINCT FROM before_rows
    OR EXISTS(SELECT 1 FROM public.normalized_catalog_offers WHERE household_id=hid AND product_id=pid2) THEN
    RAISE EXCEPTION 'Closed-pack correction changed purchase, stock, price or history';
  END IF;

  manual_offer:=jsonb_build_object('usualCents',210,'targetCents',180,'observations',jsonb_build_array(
    jsonb_build_object('id',gen_random_uuid(),'date','2026-12-29','shop','Fixture market','amountCents',199,'size',500,'unit','ml')));
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),jsonb_build_object('id',pid2,'expectedProduct',new_product,
    'expectedOffer',NULL,'product',new_product,'offer',manual_offer));
  request:=jsonb_build_object('id',pid2,'expectedProduct',new_product,'expectedOffer',manual_offer,
    'product',new_product||'{"name":"Fixture bottle corrected"}'::jsonb,'offer',NULL);
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Existing offer was erased';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  -- New tracked entries still require a manually supplied usual price.
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),jsonb_build_object(
      'id','product-'||owner_id,'expectedProduct',NULL,'expectedOffer',NULL,
      'product',jsonb_build_object('id','product-'||owner_id,'name','Fixture unpriced new catalog','ean','',
        'categoryId',NULL,'defaultLocationId',loc_a,'stockUnit','packages','packSize',500,'packUnit','ml'),'offer',NULL));
    RAISE EXCEPTION 'New tracked entry without reference price accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request||jsonb_build_object('offer',manual_offer));
  IF (SELECT data FROM public.normalized_catalog_offers WHERE household_id=hid AND product_id=pid2) IS DISTINCT FROM manual_offer THEN
    RAISE EXCEPTION 'Existing manual price or observation changed';
  END IF;
  -- #363: manual usual-price source uses an existing retailer or a known
  -- supermarket, is not a new observation, and is retained by older clients.
  old_product:=new_product||'{"name":"Fixture bottle corrected"}'::jsonb;
  request:=jsonb_build_object('id',pid2,'expectedProduct',old_product,'expectedOffer',manual_offer,
    'product',old_product,'offer',manual_offer);
  FOR result IN SELECT jsonb_build_object('offer',manual_offer||jsonb_build_object('usualRetailer',candidate))
    FROM jsonb_array_elements('["","Andere","Unknown fixture supermarket",17,{}]'::jsonb) candidate LOOP
    BEGIN
      PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request||result);
      RAISE EXCEPTION 'Unrecognized usual-price retailer accepted: %',result;
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  END LOOP;
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),
    request||jsonb_build_object('offer',manual_offer||'{"usualRetailer":"Fixture market"}'::jsonb));
  IF (SELECT data FROM public.normalized_catalog_offers WHERE household_id=hid AND product_id=pid2)
    IS DISTINCT FROM manual_offer||'{"usualRetailer":"Fixture market"}'::jsonb THEN
    RAISE EXCEPTION 'Usual retailer not saved exactly';
  END IF;
  request:=request||jsonb_build_object('expectedOffer',manual_offer||'{"usualRetailer":"Fixture market"}'::jsonb);
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request);
  IF (SELECT data FROM public.normalized_catalog_offers WHERE household_id=hid AND product_id=pid2)
    IS DISTINCT FROM manual_offer||'{"usualRetailer":"Fixture market"}'::jsonb THEN
    RAISE EXCEPTION 'Older request removed usual retailer for unchanged price';
  END IF;
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),
    request||jsonb_build_object('offer',manual_offer||'{"usualRetailer":"Lidl"}'::jsonb));
  request:=request||jsonb_build_object('expectedOffer',manual_offer||'{"usualRetailer":"Lidl"}'::jsonb);
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),
    request||jsonb_build_object('offer',manual_offer||'{"usualRetailer":null}'::jsonb));
  IF (SELECT data FROM public.normalized_catalog_offers WHERE household_id=hid AND product_id=pid2)
    IS DISTINCT FROM manual_offer||'{"usualRetailer":null}'::jsonb
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=purchase_id) IS DISTINCT FROM historical_purchase
    OR (SELECT jsonb_agg(data ORDER BY id COLLATE "C") FROM public.household_items WHERE household_id=hid AND kind IN ('stock','log','purchase')) IS DISTINCT FROM before_rows THEN
    RAISE EXCEPTION 'Clear usual retailer changed historical amounts, stock or observations';
  END IF;
  RAISE NOTICE 'PASS: usual retailer metadata persists without additional purchases or observations';
  RAISE NOTICE 'PASS: package correction preserves stock, measured remaining contents and historical prices';
END;
$test$;
ROLLBACK;
SELECT 'PASS: catalog package correction';
