-- Fictional rolled-back fixtures; run only on a disposable v2 schema.
BEGIN;
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  peer_id uuid := gen_random_uuid();
  outside_id uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  product_id text := 'product-'||gen_random_uuid();
  spare_id text := 'product-'||gen_random_uuid();
  location_id text := 'loc-'||gen_random_uuid();
  create_id uuid := gen_random_uuid();
  stock_id uuid := gen_random_uuid();
  product jsonb;
  prices jsonb := '{"usualCents":399,"targetCents":299,"observations":[]}';
  new_prices jsonb;
  request jsonb;
  receipt jsonb;
  product_changes jsonb;
  spare jsonb;
BEGIN
  INSERT INTO auth.users(id,aud,role,email)
    VALUES(owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
          (peer_id,'authenticated','authenticated',peer_id||'@example.invalid'),
          (outside_id,'authenticated','authenticated',outside_id||'@example.invalid');
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(hid,'Isolated catalog',upper(substr(replace(hid::text,'-',''),1,10)),owner_id);
  INSERT INTO public.household_members(household_id,user_id,role)
    VALUES(hid,owner_id,'owner'),(hid,peer_id,'member');
  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data)
    VALUES (hid,location_id,'location',jsonb_build_object('id',location_id,'type','custom','customName','Fixture cabinet'));
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;

  product := jsonb_build_object('id',product_id,'name','Fixture rice','ean','12345678','categoryId',NULL,
    'defaultLocationId',location_id,'stockUnit','packages','packSize',300,'packUnit','g');
  request := jsonb_build_object('id',product_id,'expectedProduct',NULL,'expectedOffer',NULL,'product',product,'offer',prices);

  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  receipt := public.mutate_normalized_catalog_offer(hid,create_id,request);
  IF receipt->>'productId' IS DISTINCT FROM product_id
    OR public.mutate_normalized_catalog_offer(hid,create_id,request) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Product creation did not replay safely';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  IF (SELECT data FROM public.normalized_catalog_offers o WHERE o.household_id=hid AND o.product_id=product->>'id')
    IS DISTINCT FROM prices THEN
    RAISE EXCEPTION 'The household peer could not read prices';
  END IF;
  BEGIN
    UPDATE public.normalized_catalog_offers SET data='{}'::jsonb WHERE household_id=hid;
    RAISE EXCEPTION 'The direct sidecar write was not restricted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  new_prices := jsonb_set(prices,'{observations}',jsonb_build_array(jsonb_build_object(
    'id',gen_random_uuid(),'date','2026-03-16','shop','Fixture market','amountCents',275,'size',300,'unit','g')));
  product_changes := product||'{"name":"Fixture brown rice"}';
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),
    jsonb_build_object('id',product_id,'expectedProduct',product,'expectedOffer',prices,
      'product',product_changes,'offer',new_prices));
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Stale product overwrite was accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id=product_id) IS DISTINCT FROM product_changes
    OR (SELECT o.data FROM public.normalized_catalog_offers o WHERE o.household_id=hid AND o.product_id=product->>'id')
      IS DISTINCT FROM new_prices THEN
    RAISE EXCEPTION 'Price/metadata edit was not atomic';
  END IF;
  PERFORM public.create_existing_normalized_stock(hid,stock_id,jsonb_build_object(
    'productId',product_id,'locationId',location_id,'stockUnit','packages','packSize',300,'packUnit','g',
    'closed',1,'opened',0,'openedRemaining',NULL,'remainingEstimated',false,'min',0,'expiry',''));
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),jsonb_build_object(
      'id',product_id,'expectedProduct',product_changes,'expectedOffer',new_prices,
      'product',product_changes||'{"packSize":600}','offer',new_prices));
    RAISE EXCEPTION 'Package size of stocked product was changed';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),jsonb_build_object(
      'id',product_id,'expectedProduct',product_changes,'expectedOffer',new_prices,'product',NULL,'offer',NULL));
    RAISE EXCEPTION 'Stocked product was deleted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  IF (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='stock-'||stock_id)
    IS DISTINCT FROM '1'::jsonb THEN RAISE EXCEPTION 'Catalog operations changed inventory'; END IF;

  spare := product||jsonb_build_object('id',spare_id,'ean','','name','Spare fixture');
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),
    jsonb_build_object('id',spare_id,'expectedProduct',NULL,'expectedOffer',NULL,'product',spare,'offer',prices));
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),
    jsonb_build_object('id',spare_id,'expectedProduct',spare,'expectedOffer',prices,'product',NULL,'offer',NULL));
  IF EXISTS (SELECT 1 FROM public.normalized_catalog_offers o WHERE o.household_id=hid AND o.product_id=spare_id)
    OR EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid AND id=spare_id) THEN
    RAISE EXCEPTION 'Unreferenced product and price record were not removed together';
  END IF;

  PERFORM set_config('request.jwt.claim.sub',outside_id::text,true);
  IF EXISTS(SELECT 1 FROM public.normalized_catalog_offers WHERE household_id=hid) THEN
    RAISE EXCEPTION 'Outsider can read household prices';
  END IF;
  BEGIN
    PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Outsider can mutate household catalog';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  RAISE NOTICE 'PASS: v2 catalog and offers are isolated, atomic and idempotent';
END;
$test$;
ROLLBACK;
