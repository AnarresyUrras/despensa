-- All data is fictional; run only in the empty isolated V2 database.
BEGIN;
DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid();
  peer_id uuid:=gen_random_uuid();
  outsider_id uuid:=gen_random_uuid();
  hid uuid;
  invite text;
  pid text;
  loc text;
  stock_id text;
  stock_result jsonb;
  stock_before jsonb;
  ledger_before jsonb;
  promo_id uuid:=gen_random_uuid();
  op uuid:=gen_random_uuid();
  today date:=(now() AT TIME ZONE 'Europe/Berlin')::date;
  promotion jsonb;
  changed jsonb;
  payload jsonb;
  receipt jsonb;
  item jsonb;
  product jsonb;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) THEN RAISE EXCEPTION 'Use empty isolated test database'; END IF;
  INSERT INTO auth.users(id,aud,role,email)
    SELECT u,'authenticated','authenticated',u||'@example.invalid'
    FROM unnest(ARRAY[owner_id,peer_id,outsider_id]) u;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  hid:=public.create_normalized_household('Fictional promotion');
  SELECT join_code INTO STRICT invite FROM public.households WHERE id=hid;
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  PERFORM public.join_household(invite);
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SELECT id INTO STRICT loc FROM public.household_items WHERE household_id=hid AND kind='location' AND data->>'type'='cabinet';
  stock_result:=public.create_normalized_manual_stock(hid,gen_random_uuid(),jsonb_build_object(
    'name','Fixture rice','ean','','locationId',loc,'freezerLayoutId',NULL,'freezerBoxId',NULL,
    'stockUnit','packages','packSize',500,'packUnit','g','closed',1,'opened',0,
    'openedRemaining',NULL,'remainingEstimated',false,'min',2,'expiry',''));
  pid:=stock_result->>'productId'; stock_id:=stock_result->>'stockId';
  SELECT data INTO STRICT stock_before FROM public.household_items WHERE household_id=hid AND id=stock_id;
  promotion:=jsonb_build_object('productId',pid,'shop','Fixture market','date',today,'amountCents',100,'size',500,
    'unit','g','validFrom',today,'validUntil',today+5,'source','Fictional flyer','active',true);
  IF public.save_active_promotion(hid,promo_id,0,promotion)<>1 THEN RAISE EXCEPTION 'Promotion save failed'; END IF;
  IF public.save_active_promotion(hid,promo_id,0,promotion)<>1 THEN RAISE EXCEPTION 'Promotion retry failed'; END IF;
  IF (SELECT data FROM public.active_promotions WHERE household_id=hid AND id=promo_id) IS DISTINCT FROM promotion THEN
    RAISE EXCEPTION 'Promotion read not confirmed'; END IF;
  BEGIN
    PERFORM public.save_active_promotion(hid,promo_id,1,promotion||jsonb_build_object('validUntil',today-1));
    RAISE EXCEPTION 'Invalid validity accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.save_active_promotion(hid,promo_id,1,promotion||jsonb_build_object('source',''));
    RAISE EXCEPTION 'Empty source accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.save_active_promotion(hid,promo_id,1,promotion||jsonb_build_object('validFrom','0001-01-01'));
    RAISE EXCEPTION 'Unsupported year accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  payload:=jsonb_build_object('id',promo_id,'revision',1,'packages',2);
  BEGIN
    PERFORM public.add_promotion_to_shopping(hid,op,payload);
    RAISE EXCEPTION 'Low-stock automatic need duplicated';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  -- Use a different existing catalog product for the no-overlap path
  -- rather than bypassing normalized storage guards to change stock.
  pid:='product-'||gen_random_uuid();
  product:=jsonb_build_object('id',pid,'name','Fixture beans','ean','','categoryId',NULL,
    'defaultLocationId',NULL,'stockUnit','packages','packSize',500,'packUnit','g');
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),jsonb_build_object(
    'id',pid,'expectedProduct',NULL,'expectedOffer',NULL,'product',product,
    'offer','{"usualCents":300,"targetCents":150,"observations":[]}'::jsonb));
  promo_id:=gen_random_uuid();
  promotion:=promotion||jsonb_build_object('productId',pid);
  IF public.save_active_promotion(hid,promo_id,0,promotion)<>1 THEN RAISE EXCEPTION 'Second promotion save failed'; END IF;
  payload:=jsonb_build_object('id',promo_id,'revision',1,'packages',2);
  SELECT coalesce(jsonb_agg(data ORDER BY id),'[]'::jsonb) INTO ledger_before
    FROM public.household_items WHERE household_id=hid AND kind IN ('purchase','log');
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  IF NOT EXISTS(SELECT 1 FROM public.active_promotions WHERE household_id=hid AND id=promo_id) THEN RAISE EXCEPTION 'Peer read denied'; END IF;
  changed:=promotion||jsonb_build_object('amountCents',90);
  IF public.save_active_promotion(hid,promo_id,1,changed)<>2 THEN RAISE EXCEPTION 'Peer save failed'; END IF;
  BEGIN
    PERFORM public.save_active_promotion(hid,promo_id,1,promotion);
    RAISE EXCEPTION 'Stale update accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.add_promotion_to_shopping(hid,op,payload);
    RAISE EXCEPTION 'Stale shopping promotion accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  IF EXISTS(SELECT 1 FROM public.active_promotions WHERE household_id=hid) THEN RAISE EXCEPTION 'Outsider read'; END IF;
  BEGIN
    PERFORM public.save_active_promotion(hid,promo_id,2,promotion);
    RAISE EXCEPTION 'Outsider saved';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.add_promotion_to_shopping(hid,op,payload||'{"revision":2}');
    RAISE EXCEPTION 'Outsider added';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  payload:=payload||'{"revision":2}';
  receipt:=public.add_promotion_to_shopping(hid,op,payload);
  SELECT data INTO STRICT item FROM public.household_items WHERE household_id=hid AND id=receipt->>'shoppingId';
  IF item IS DISTINCT FROM jsonb_build_object('id','offer-shopping:'||op,'name','Fixture beans','qty',1000,'unit','g','note','Fixture market','done',false)
    OR public.add_promotion_to_shopping(hid,op,payload) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb
    OR (SELECT coalesce(jsonb_agg(data ORDER BY id),'[]'::jsonb) FROM public.household_items
      WHERE household_id=hid AND kind IN ('purchase','log')) IS DISTINCT FROM ledger_before
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=stock_id) IS DISTINCT FROM stock_before THEN
    RAISE EXCEPTION 'Shopping proposal made incorrect mutations'; END IF;
  BEGIN
    PERFORM public.add_promotion_to_shopping(hid,gen_random_uuid(),payload);
    RAISE EXCEPTION 'Duplicate proposal accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  IF public.save_active_promotion(hid,promo_id,2,changed||'{"active":false}')<>3 THEN
    RAISE EXCEPTION 'Deactivate failed'; END IF;
  BEGIN
    PERFORM public.add_promotion_to_shopping(hid,gen_random_uuid(),payload||'{"revision":3}');
    RAISE EXCEPTION 'Inactive offer accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  RESET ROLE;
  IF has_function_privilege('anon','public.save_active_promotion(uuid,uuid,integer,jsonb)','EXECUTE') OR
    has_function_privilege('anon','public.add_promotion_to_shopping(uuid,uuid,jsonb)','EXECUTE') OR
    has_table_privilege('authenticated','public.active_promotions','INSERT') OR
    EXISTS(SELECT 1 FROM public.household_storage_v2_transactions WHERE household_id=hid) THEN
    RAISE EXCEPTION 'Invalid promotion ACL or leaked transaction gate'; END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: active promotion CAS, dates, source, RLS, shopping idempotency and rollback';
