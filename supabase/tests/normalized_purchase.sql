-- BUG-143: run only on a disposable database with all purchase migrations
-- and at least one fictional auth user. Only a fresh fixture uses active v2.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $setup$
DECLARE
  actor uuid;
  household uuid := gen_random_uuid();
  location text := 'loc-' || gen_random_uuid();
  retailer text := 'retailer-' || gen_random_uuid();
  product text := 'product-' || gen_random_uuid();
  purchase text := gen_random_uuid()::text;
  request jsonb;
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES (household,'Fictional normalized purchase',
      upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role)
    VALUES (household,actor,'owner');

  -- Set up this test-only household and seed a single valid location.
  UPDATE public.household_storage_contracts
    SET version=2 WHERE household_id=household;
  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES (household,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data)
    VALUES (household,location,'location',jsonb_build_object(
      'id',location,'type','custom','customName','Fixture pantry'));
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=household;

  request := jsonb_build_object(
    'id',purchase,'date','2026-12-19','store','Fixture Market','retailerId',retailer,
    'createRetailer',true,'currency','EUR','totalCents',470,'couponCents',50,
    'newProducts',jsonb_build_array(jsonb_build_object(
      'id',product,'name','Fixture beans','ean','','categoryId',NULL,'stockUnit','cans')),
    'lines',jsonb_build_array(
      jsonb_build_object('id','row-1','description','Fixture beans','productId',product,
        'locationId',location,'packageCount',2,'packSize',400,'packUnit','g',
        'amountCents',180,'onOffer',true,'referenceAmountCents',NULL),
      jsonb_build_object('id','row-2','description','Fixture rice','amountCents',340)
    ));
  PERFORM set_config('normalized_purchase.household',household::text,true);
  PERFORM set_config('normalized_purchase.operation',gen_random_uuid()::text,true);
  PERFORM set_config('normalized_purchase.request',request::text,true);
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
END;
$setup$;

SET LOCAL ROLE authenticated;
DO $purchase$
DECLARE
  household uuid := current_setting('normalized_purchase.household')::uuid;
  operation uuid := current_setting('normalized_purchase.operation')::uuid;
  request jsonb := current_setting('normalized_purchase.request')::jsonb;
  receipt jsonb;
  replay jsonb;
BEGIN
  receipt := public.register_normalized_purchase(household,operation,request);
  replay := public.register_normalized_purchase(household,operation,request);
  IF replay IS DISTINCT FROM receipt THEN RAISE EXCEPTION 'Purchase replay must return the original receipt'; END IF;
  IF receipt#>'{purchase,totalCents}' IS DISTINCT FROM '470'::jsonb
    OR receipt#>'{purchase,couponCents}' IS DISTINCT FROM '50'::jsonb
    OR receipt#>'{purchase,lines,0,amountCents}' IS DISTINCT FROM '180'::jsonb
    OR receipt#>'{purchase,lines,0,onOffer}' IS DISTINCT FROM 'true'::jsonb
    OR receipt#>'{purchase,lines,1,amountCents}' IS DISTINCT FROM '340'::jsonb
    OR receipt#>'{stockIds,1}' IS DISTINCT FROM 'null'::jsonb
    OR jsonb_array_length(receipt->'records') IS DISTINCT FROM 5 THEN
    RAISE EXCEPTION 'Unexpected normalized purchase receipt: %',receipt;
  END IF;
  PERFORM set_config('normalized_purchase.receipt',receipt::text,true);
END;
$purchase$;
RESET ROLE;

DO $verify$
DECLARE
  household uuid := current_setting('normalized_purchase.household')::uuid;
  operation uuid := current_setting('normalized_purchase.operation')::uuid;
  request jsonb := current_setting('normalized_purchase.request')::jsonb;
  receipt jsonb := current_setting('normalized_purchase.receipt')::jsonb;
  stock_id text := receipt#>>'{stockIds,0}';
BEGIN
  IF (SELECT count(*) FROM public.household_items WHERE household_id=household AND kind='stock') <> 1
    OR (SELECT data FROM public.household_items
      WHERE household_id=household AND kind='stock' AND id=stock_id) IS DISTINCT FROM
      jsonb_build_object('id',stock_id,'productId',request#>>'{newProducts,0,id}',
        'locationId',request#>>'{lines,0,locationId}','closed',2,'opened',0,
        'openedRemaining',NULL,'min',0) THEN
    RAISE EXCEPTION 'Purchase or replay wrote incorrect stock';
  END IF;
  IF (SELECT data->>'stockUnit' FROM public.household_items
      WHERE household_id=household AND kind='product' AND id=request#>>'{newProducts,0,id}') IS DISTINCT FROM 'cans'
    OR (SELECT data->'aliases' FROM public.household_items
      WHERE household_id=household AND kind='retailer' AND id=request->>'retailerId') IS DISTINCT FROM '["Fixture Market"]'::jsonb
    OR (SELECT count(*) FROM public.household_items WHERE household_id=household AND kind='log') <> 1
    OR (SELECT count(*) FROM public.household_items WHERE household_id=household AND kind='purchase') <> 1
    OR (SELECT result FROM public.inventory_operations WHERE household_id=household AND operation_id=operation)
      IS DISTINCT FROM receipt
    OR EXISTS (SELECT 1 FROM public.household_storage_v2_transactions WHERE household_id=household) THEN
    RAISE EXCEPTION 'Unexpected purchase side effects or missing master/ledger records';
  END IF;
END;
$verify$;

ROLLBACK;
SELECT 'PASS: normalized purchase and idempotent retry' AS result;
