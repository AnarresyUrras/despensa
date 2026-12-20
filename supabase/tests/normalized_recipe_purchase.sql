-- BUG-143: run only on a disposable migrated database with a fictional Auth user.
-- Exercise the purchase of a persisted v2 recipe shortage, then roll back.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $setup$
DECLARE
  actor uuid;
  household uuid := gen_random_uuid();
  location text := 'loc-' || gen_random_uuid();
  product text := 'product-' || gen_random_uuid();
  stock text := 'stock-' || gen_random_uuid();
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES (household,'Fictional recipe purchase',
      upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role)
    VALUES (household,actor,'owner');
  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=household;
  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES (household,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (household,location,'location',jsonb_build_object(
      'id',location,'type','custom','customName','Fixture pantry')),
    (household,product,'product',jsonb_build_object(
      'id',product,'name','Fixture beans','ean','','categoryId',NULL,
      'defaultLocationId',location,'stockUnit','cans','packSize',400,'packUnit','g')),
    (household,stock,'stock',jsonb_build_object(
      'id',stock,'productId',product,'locationId',location,'closed',0,'opened',0,
      'openedRemaining',NULL,'min',0));
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=household;
  PERFORM set_config('normalized_recipe_purchase.hid',household::text,true);
  PERFORM set_config('normalized_recipe_purchase.target',jsonb_build_object(
    'stockId',stock,'productId',product,'locationId',location,
    'stockUnit','cans','packSize',400,'packUnit','g')::text,true);
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
END;
$setup$;

SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  household uuid := current_setting('normalized_recipe_purchase.hid')::uuid;
  target jsonb := current_setting('normalized_recipe_purchase.target')::jsonb;
  shopping_id text := 'physical-manual:["beans","g"]';
  first_operation uuid := gen_random_uuid();
  second_operation uuid := gen_random_uuid();
  first_request jsonb;
  first_receipt jsonb;
  second_receipt jsonb;
  shopping jsonb;
BEGIN
  PERFORM public.add_normalized_recipe_shortages(household,gen_random_uuid(),
    jsonb_build_object('entries',jsonb_build_array(
      jsonb_build_object('id',shopping_id,'name','Beans','qty',2000,'unit','g','expected',NULL))));
  SELECT data INTO STRICT shopping FROM public.household_items WHERE household_id=household AND id=shopping_id;
  first_request := jsonb_build_object('shopping',shopping,'target',target,'packages',2);
  first_receipt := public.confirm_normalized_recipe_purchase(household,first_operation,first_request);
  SELECT data INTO STRICT shopping FROM public.household_items WHERE household_id=household AND id=shopping_id;

  IF first_receipt->'remainingQuantity' IS DISTINCT FROM '1200'::jsonb
    OR shopping->'qty' IS DISTINCT FROM '1200'::jsonb
    OR (SELECT data->'closed' FROM public.household_items
      WHERE household_id=household AND id=target->>'stockId') IS DISTINCT FROM '2'::jsonb THEN
    RAISE EXCEPTION 'Partial physical purchase did not reconcile';
  END IF;
  BEGIN
    PERFORM public.confirm_normalized_recipe_purchase(household,gen_random_uuid(),first_request);
    RAISE EXCEPTION 'Expected stale shopping snapshot rejection';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  BEGIN
    PERFORM public.confirm_normalized_recipe_purchase(household,gen_random_uuid(),
      jsonb_build_object('shopping',shopping,'target',jsonb_set(target,'{packSize}','500'::jsonb),'packages',3));
    RAISE EXCEPTION 'Expected stale packaging snapshot rejection';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  second_receipt := public.confirm_normalized_recipe_purchase(household,second_operation,
    jsonb_build_object('shopping',shopping,'target',target,'packages',3));
  IF second_receipt->'remainingQuantity' IS DISTINCT FROM '0'::jsonb
    OR (SELECT data->'closed' FROM public.household_items
      WHERE household_id=household AND id=target->>'stockId') IS DISTINCT FROM '5'::jsonb
    OR EXISTS (SELECT 1 FROM public.household_items WHERE household_id=household AND id=shopping_id)
    OR public.confirm_normalized_recipe_purchase(household,first_operation,first_request)
      IS DISTINCT FROM (first_receipt || '{"replayed":true}'::jsonb)
    OR (SELECT count(*) FROM public.household_items WHERE household_id=household AND kind='log') <> 2
    OR (SELECT data->'closed' FROM public.household_items
      WHERE household_id=household AND id=target->>'stockId') IS DISTINCT FROM '5'::jsonb
    OR EXISTS (SELECT 1 FROM public.household_items WHERE household_id=household AND kind='purchase') THEN
    RAISE EXCEPTION 'Final purchase or replay wrote incorrect stock, list, expenses or movements';
  END IF;
END;
$test$;
DO $new_product$
DECLARE
  household uuid := current_setting('normalized_recipe_purchase.hid')::uuid;
  location text := current_setting('normalized_recipe_purchase.target')::jsonb->>'locationId';
  shopping_id text := 'physical-manual:["chickpeas","g"]';
  operation uuid := gen_random_uuid();
  product_id text := 'product-'||operation;
  target jsonb := jsonb_build_object('newProduct',true,'name','Chickpeas','locationId',location,
    'stockUnit','cans','packSize',400,'packUnit','g');
  shopping jsonb;
  request jsonb;
  receipt jsonb;
BEGIN
  PERFORM public.add_normalized_recipe_shortages(household,gen_random_uuid(),
    jsonb_build_object('entries',jsonb_build_array(
      jsonb_build_object('id',shopping_id,'name','Chickpeas','qty',1000,'unit','g','expected',NULL))));
  SELECT data INTO STRICT shopping FROM public.household_items WHERE household_id=household AND id=shopping_id;
  request := jsonb_build_object('shopping',shopping,'target',target,'packages',1);
  receipt := public.confirm_normalized_recipe_purchase(household,operation,request);
  IF receipt->>'productId' IS DISTINCT FROM product_id
    OR receipt->'remainingQuantity' IS DISTINCT FROM '600'::jsonb
    OR public.confirm_normalized_recipe_purchase(household,operation,request)
      IS DISTINCT FROM (receipt || '{"replayed":true}'::jsonb) THEN
    RAISE EXCEPTION 'Unexpected new-product receipt or replay: %',receipt;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.household_items i WHERE i.household_id=household
       AND i.kind='product' AND i.id=product_id AND i.data->>'defaultLocationId'=location
       AND i.data->'packSize'='400'::jsonb AND i.data->>'name'='Chickpeas')
    OR NOT EXISTS (SELECT 1 FROM public.household_items i WHERE i.household_id=household
       AND i.kind='stock' AND i.id=receipt->>'stockId' AND i.data->>'productId'=product_id
       AND i.data->>'locationId'=location AND i.data->'closed'='1'::jsonb)
    OR (SELECT data->'qty' FROM public.household_items WHERE household_id=household AND id=shopping_id)
       IS DISTINCT FROM '600'::jsonb THEN
    RAISE EXCEPTION 'New product, stock or remainder diverged';
  END IF;

  SELECT data INTO STRICT shopping FROM public.household_items WHERE household_id=household AND id=shopping_id;
  BEGIN
    PERFORM public.confirm_normalized_recipe_purchase(household,gen_random_uuid(),
      jsonb_build_object('shopping',shopping,'target',jsonb_set(target,'{name}','" cHiCkPeAs "'),'packages',1));
    RAISE EXCEPTION 'Expected duplicate product rejection';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  IF (SELECT count(*) FROM public.household_items WHERE household_id=household AND kind='product')<>2
    OR (SELECT count(*) FROM public.household_items WHERE household_id=household AND kind='stock')<>2
    OR (SELECT count(*) FROM public.household_items WHERE household_id=household AND kind='log')<>3
    OR EXISTS (SELECT 1 FROM public.household_items WHERE household_id=household AND kind='purchase') THEN
    RAISE EXCEPTION 'Replay or duplicate made unexpected changes';
  END IF;
END;
$new_product$;
RESET ROLE;

DO $seed_master$
DECLARE
  household uuid := current_setting('normalized_recipe_purchase.hid')::uuid;
  original_location text := current_setting('normalized_recipe_purchase.target')::jsonb->>'locationId';
  location text := 'loc-'||gen_random_uuid();
  product_id text := 'product-'||gen_random_uuid();
BEGIN
  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(household,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (household,location,'location',jsonb_build_object('id',location,'type','custom','customName','Other pantry')),
    (household,product_id,'product',jsonb_build_object('id',product_id,'name','Lentils','ean','',
      'categoryId',NULL,'defaultLocationId',original_location,'stockUnit','cans','packSize',400,'packUnit','g'));
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=household;
  PERFORM set_config('normalized_recipe_purchase.master',jsonb_build_object(
    'existingProduct',true,'productId',product_id,'locationId',location,
    'stockUnit','cans','packSize',400,'packUnit','g')::text,true);
END;
$seed_master$;

SET LOCAL ROLE authenticated;
DO $known_product$
DECLARE
  household uuid := current_setting('normalized_recipe_purchase.hid')::uuid;
  target jsonb := current_setting('normalized_recipe_purchase.master')::jsonb;
  shopping_id text := 'physical-manual:["lentils","g"]';
  operation uuid := gen_random_uuid();
  shopping jsonb;
  product_before jsonb;
  request jsonb;
  receipt jsonb;
  next_receipt jsonb;
BEGIN
  PERFORM public.add_normalized_recipe_shortages(household,gen_random_uuid(),
    jsonb_build_object('entries',jsonb_build_array(
      jsonb_build_object('id',shopping_id,'name','Lentils','qty',1000,'unit','g','expected',NULL))));
  SELECT data INTO STRICT shopping FROM public.household_items WHERE household_id=household AND id=shopping_id;
  SELECT data INTO STRICT product_before FROM public.household_items
    WHERE household_id=household AND id=target->>'productId';
  request := jsonb_build_object('shopping',shopping,'target',target,'packages',2);
  receipt := public.confirm_normalized_recipe_purchase(household,operation,request);
  IF receipt->>'productId' IS DISTINCT FROM target->>'productId'
    OR receipt->'remainingQuantity' IS DISTINCT FROM '200'::jsonb
    OR public.confirm_normalized_recipe_purchase(household,operation,request)
      IS DISTINCT FROM (receipt || '{"replayed":true}'::jsonb) THEN
    RAISE EXCEPTION 'Unexpected existing master purchase receipt or replay: %',receipt;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.household_items i WHERE i.household_id=household
       AND i.kind='stock' AND i.id=receipt->>'stockId' AND i.data->>'productId'=target->>'productId'
       AND i.data->>'locationId'=target->>'locationId' AND i.data->'closed'='2'::jsonb)
    OR (SELECT data FROM public.household_items WHERE household_id=household AND id=target->>'productId')
       IS DISTINCT FROM product_before
    OR (SELECT data->'qty' FROM public.household_items WHERE household_id=household AND id=shopping_id)
       IS DISTINCT FROM '200'::jsonb
    OR (SELECT count(*) FROM public.household_items WHERE household_id=household AND kind='product')<>3
    OR (SELECT count(*) FROM public.household_items WHERE household_id=household AND kind='stock')<>3 THEN
    RAISE EXCEPTION 'Existing product was duplicated or changed instead of recording its first placement';
  END IF;
  SELECT data INTO STRICT shopping FROM public.household_items WHERE household_id=household AND id=shopping_id;
  request := jsonb_build_object('shopping',shopping,'target',target,'packages',1);
  next_receipt := public.confirm_normalized_recipe_purchase(household,gen_random_uuid(),request);
  IF next_receipt->>'stockId' IS DISTINCT FROM receipt->>'stockId'
    OR (SELECT count(*) FROM public.household_items WHERE household_id=household AND kind='stock')<>3
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=household AND id=receipt->>'stockId')
       IS DISTINCT FROM '3'::jsonb THEN
    RAISE EXCEPTION 'The reviewed location did not reuse its now-existing placement';
  END IF;
END;
$known_product$;
RESET ROLE;

DO $seed_unknown_packaging$
DECLARE
  household uuid := current_setting('normalized_recipe_purchase.hid')::uuid;
  location text := current_setting('normalized_recipe_purchase.target')::jsonb->>'locationId';
  product_id text := 'product-'||gen_random_uuid();
  stock_id text := 'stock-'||gen_random_uuid();
BEGIN
  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(household,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (household,product_id,'product',jsonb_build_object(
      'id',product_id,'name','Peas','ean','','categoryId',NULL,
      'defaultLocationId',location,'stockUnit','bags','packSize',NULL,'packUnit',NULL)),
    (household,stock_id,'stock',jsonb_build_object(
      'id',stock_id,'productId',product_id,'locationId',location,'closed',0,'opened',1,
      'openedRemaining',NULL,'min',0));
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=household;
  PERFORM set_config('normalized_recipe_purchase.unknown_pack',jsonb_build_object(
    'stockId',stock_id,'productId',product_id,'locationId',location,
    'stockUnit','bags','packSize',NULL,'packUnit',NULL)::text,true);
END;
$seed_unknown_packaging$;

SET LOCAL ROLE authenticated;
DO $learn_packaging$
DECLARE
  household uuid := current_setting('normalized_recipe_purchase.hid')::uuid;
  target jsonb := current_setting('normalized_recipe_purchase.unknown_pack')::jsonb;
  shopping_id text := 'physical-manual:["peas","g"]';
  operation uuid := gen_random_uuid();
  shopping jsonb;
  request jsonb;
  receipt jsonb;
  product jsonb;
  stock jsonb;
BEGIN
  PERFORM public.add_normalized_recipe_shortages(household,gen_random_uuid(),
    jsonb_build_object('entries',jsonb_build_array(
      jsonb_build_object('id',shopping_id,'name','Peas','qty',1000,'unit','g','expected',NULL))));
  SELECT data INTO STRICT shopping FROM public.household_items WHERE household_id=household AND id=shopping_id;
  request := jsonb_build_object('shopping',shopping,'target',target,'packages',1,
    'packageDetails',jsonb_build_object('packSize',400,'packUnit','g'));
  receipt := public.confirm_normalized_recipe_purchase(household,operation,request);
  SELECT data INTO STRICT product FROM public.household_items WHERE household_id=household AND id=target->>'productId';
  SELECT data INTO STRICT stock FROM public.household_items WHERE household_id=household AND id=target->>'stockId';
  IF receipt->'remainingQuantity' IS DISTINCT FROM '600'::jsonb
    OR NOT receipt->'records' @> jsonb_build_array(jsonb_build_object('id',target->>'productId','kind','product'))
    OR product->'packSize' IS DISTINCT FROM '400'::jsonb OR product->>'packUnit' IS DISTINCT FROM 'g'
    OR stock->'closed' IS DISTINCT FROM '1'::jsonb OR stock->'opened' IS DISTINCT FROM '1'::jsonb
    OR stock->'openedRemaining' IS DISTINCT FROM 'null'::jsonb
    OR public.confirm_normalized_recipe_purchase(household,operation,request)
      IS DISTINCT FROM (receipt || '{"replayed":true}'::jsonb) THEN
    RAISE EXCEPTION 'Explicit packaging changed opened stock or did not reconcile';
  END IF;

  SELECT data INTO STRICT shopping FROM public.household_items WHERE household_id=household AND id=shopping_id;
  BEGIN
    PERFORM public.confirm_normalized_recipe_purchase(household,gen_random_uuid(),
      (request || jsonb_build_object('shopping',shopping,'packageDetails','{"packSize":500,"packUnit":"g"}'::jsonb)));
    RAISE EXCEPTION 'Expected stale packaging to be rejected';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  IF (SELECT data->'packSize' FROM public.household_items WHERE household_id=household AND id=target->>'productId')
        IS DISTINCT FROM '400'::jsonb
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=household AND id=target->>'stockId')
        IS DISTINCT FROM '1'::jsonb THEN
    RAISE EXCEPTION 'Stale package details overwrote metadata or added stock';
  END IF;
END;
$learn_packaging$;
RESET ROLE;

ROLLBACK;
SELECT 'PASS: v2 physical recipe purchase, partial fulfillment and replay' AS result;
