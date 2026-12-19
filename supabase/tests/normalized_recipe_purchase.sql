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
RESET ROLE;

ROLLBACK;
SELECT 'PASS: v2 physical recipe purchase, partial fulfillment and replay' AS result;
