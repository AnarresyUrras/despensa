-- RECEIPT-01: run in an isolated Supabase test project only.
-- Requires an existing test auth user. All fixtures and trigger DDL roll back.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION pg_temp.receipt_reject_purchase() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind='purchase' AND NEW.household_id::text=current_setting('receipt.test_household',true)
    AND current_setting('receipt.fail_purchase',true)='on' THEN
    RAISE EXCEPTION 'Injected receipt purchase failure' USING ERRCODE='P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER receipt_reject_purchase BEFORE INSERT ON public.household_items
FOR EACH ROW EXECUTE FUNCTION pg_temp.receipt_reject_purchase();
DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  retry_op uuid := gen_random_uuid();
  fail_op uuid := gen_random_uuid();
  weighted_op uuid := gen_random_uuid();
  new_op uuid := gen_random_uuid();
  repeated_new_op uuid := gen_random_uuid();
  request_data jsonb;
  weighted_request jsonb;
  new_request jsonb;
  result_data jsonb;
  current_data jsonb;
  before_rows jsonb;
  after_rows jsonb;
  n bigint;
BEGIN
  IF has_function_privilege('anon','public.register_receipt_purchase(uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('service_role','public.register_receipt_purchase(uuid,uuid,jsonb)','EXECUTE')
    OR NOT has_function_privilege('authenticated','public.register_receipt_purchase(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected receipt RPC privileges';
  END IF;
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('receipt.test_household',hid::text,true);
  PERFORM set_config('receipt.fail_purchase','off',true);
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'Fictional receipt test',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (other_hid,'Fictional second household',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'category','cat','{"id":"category","name":"Kühlschrank"}'),
    (hid,'milk','catalog','{"id":"milk","name":"Fictional milk","defaultLocation":"Kühlschrank","packSize":1000,"unit":"ml","usualPrice":2,"bestPrice":2,"priceHistory":[]}'),
    (hid,'old-product','catalog','{"id":"old-product","name":"Fictional old product","defaultLocation":"Kühlschrank","packSize":1,"unit":"Stk","receiptAliases":[{"retailer":"REWE","description":"MILCH"}],"priceHistory":[]}'),
    (hid,'milk-stock','stock','{"id":"milk-stock","name":"Fictional milk","location":"Kühlschrank","unit":"Packungen","closed":1,"opened":0,"min":4}'),
    (other_hid,'milk','catalog','{"id":"milk","name":"Other household milk","defaultLocation":"Kühlschrank","packSize":1000,"unit":"ml","priceHistory":[]}'),
    (other_hid,'foreign-product','catalog','{"id":"foreign-product","name":"Other household exclusive product","defaultLocation":"Kühlschrank","packSize":1,"unit":"Stk","priceHistory":[]}');
  request_data := '{"retailer":"REWE","date":"2026-12-12","totalCents":422,"items":[
    {"description":"Milk","sourceDescription":"MILCH","kind":"product","amountCents":298,"destination":"existing","productId":"milk","quantity":2,"unit":"Stück","location":"Kühlschrank"},
    {"description":"Milk","sourceDescription":"MILCH","kind":"product","amountCents":149,"destination":"existing","productId":"milk","quantity":1,"unit":"Stück","location":"Kühlschrank"},
    {"description":"Pfand","sourceDescription":"PFAND","kind":"deposit","amountCents":25,"destination":"expense"},
    {"description":"Discount","sourceDescription":"RABATT","kind":"discount","amountCents":-50,"destination":"expense"}]}';

  -- A non-member cannot confirm a receipt or access a different household.
  BEGIN
    PERFORM public.register_receipt_purchase(other_hid,gen_random_uuid(),request_data);
    RAISE EXCEPTION 'Expected household access denial';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- Invalid totals and cross-household product IDs must not leave mutations.
  BEGIN
    PERFORM public.register_receipt_purchase(hid,gen_random_uuid(),request_data||'{"totalCents":423}');
    RAISE EXCEPTION 'Expected invalid total rejection';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.register_receipt_purchase(hid,gen_random_uuid(),
      jsonb_set(request_data,'{items,1,productId}','"foreign-product"'));
    RAISE EXCEPTION 'Expected missing product rejection';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  SELECT data INTO current_data FROM public.household_items WHERE household_id=hid AND id='milk-stock';
  IF current_data->'closed' IS DISTINCT FROM '1'::jsonb THEN RAISE EXCEPTION 'Invalid receipt changed stock'; END IF;

  -- Confirm repeated items once, with exact total and a corrected alias.
  result_data := public.register_receipt_purchase(hid,op,request_data);
  IF result_data->>'action' IS DISTINCT FROM 'register_receipt_purchase'
    OR result_data->'replayed' IS DISTINCT FROM 'false'::jsonb
    OR result_data->>'receiptFingerprint' IS NULL THEN RAISE EXCEPTION 'Invalid receipt result'; END IF;
  SELECT data INTO current_data FROM public.household_items WHERE household_id=hid AND id='milk-stock';
  IF current_data->'closed' IS DISTINCT FROM '4'::jsonb THEN RAISE EXCEPTION 'Incorrect stock after purchase'; END IF;
  IF NOT current_data @> '{
    "packSize":1000,
    "packUnit":"ml",
    "openedRemaining":null,
    "remainingEstimated":false
  }'::jsonb THEN
    RAISE EXCEPTION 'Receipt did not enrich existing milk stock';
  END IF;
  SELECT data INTO current_data FROM public.household_items WHERE household_id=hid AND id='milk';
  IF jsonb_array_length(current_data->'priceHistory')<>2
    OR current_data#>'{priceHistory,0,size}' IS DISTINCT FROM '2000'::jsonb
    OR current_data#>'{priceHistory,0,price}' IS DISTINCT FROM '2.98'::jsonb
    OR current_data#>'{receiptAliases,0,description}' IS DISTINCT FROM '"milch"'::jsonb THEN
    RAISE EXCEPTION 'Incorrect observations or learned alias';
  END IF;
  SELECT data INTO current_data FROM public.household_items WHERE household_id=hid AND id='old-product';
  IF current_data->'receiptAliases' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'Old alias was not corrected'; END IF;
  SELECT data INTO current_data FROM public.household_items WHERE household_id=hid AND id='receipt:'||op::text;
  IF current_data->'price' IS DISTINCT FROM '4.22'::jsonb OR current_data->'qty' IS DISTINCT FROM '1'::jsonb
    OR current_data->>'date' IS DISTINCT FROM '2026-12-12' THEN RAISE EXCEPTION 'Incorrect receipt expense'; END IF;
  SELECT count(*) INTO n FROM public.household_items WHERE household_id=hid AND kind='purchase';
  IF n<>1 THEN RAISE EXCEPTION 'Double-counted expenses'; END IF;
  IF EXISTS(SELECT 1 FROM public._shopping_requirements_for_checks(hid) WHERE requirement_id='auto:milk-stock') THEN
    RAISE EXCEPTION 'Satisfied minimum stock remains a shopping requirement';
  END IF;

  -- Same operation ID is replayed, not applied again; different input is rejected.
  result_data := public.register_receipt_purchase(hid,op,request_data);
  IF result_data->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Receipt retry failed'; END IF;
  BEGIN
    PERFORM public.register_receipt_purchase(hid,op,request_data||'{"allowDuplicate":true}');
    RAISE EXCEPTION 'Expected changed retry rejection';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.register_receipt_purchase(hid,retry_op,request_data);
    RAISE EXCEPTION 'Expected duplicate warning';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  SELECT data INTO current_data FROM public.household_items WHERE household_id=hid AND id='milk-stock';
  IF current_data->'closed' IS DISTINCT FROM '4'::jsonb THEN RAISE EXCEPTION 'Retry changed stock'; END IF;
  IF EXISTS(SELECT 1 FROM public.inventory_operations WHERE household_id=hid AND operation_id=retry_op) THEN
    RAISE EXCEPTION 'Duplicate warning consumed operation'; END IF;

  -- Inject a failure at the final expense insert: all earlier writes must roll back.
  SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) INTO before_rows FROM public.household_items i WHERE i.household_id=hid;
  PERFORM set_config('receipt.fail_purchase','on',true);
  BEGIN
    PERFORM public.register_receipt_purchase(hid,fail_op,request_data||'{"allowDuplicate":true}');
    RAISE EXCEPTION 'Expected injected failure';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Injected receipt purchase failure' THEN RAISE; END IF;
  END;
  PERFORM set_config('receipt.fail_purchase','off',true);
  SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) INTO after_rows FROM public.household_items i WHERE i.household_id=hid;
  IF before_rows IS DISTINCT FROM after_rows OR EXISTS(SELECT 1 FROM public.inventory_operations WHERE household_id=hid AND operation_id=fail_op) THEN
    RAISE EXCEPTION 'Receipt failure was not atomic'; END IF;

  -- An explicitly accepted duplicate is a separate purchase.
  PERFORM public.register_receipt_purchase(hid,retry_op,request_data||'{"allowDuplicate":true}');
  SELECT data INTO current_data FROM public.household_items WHERE household_id=hid AND id='milk-stock';
  IF current_data->'closed' IS DISTINCT FROM '7'::jsonb THEN RAISE EXCEPTION 'Explicit duplicate was not registered'; END IF;

  -- Measured amounts convert only when the catalog contains the exact pack equivalence.
  weighted_request := '{"retailer":"REWE","date":"2026-12-12","totalCents":199,"items":[
    {"description":"Milk","sourceDescription":"MILCH","kind":"product","amountCents":199,"destination":"existing","productId":"milk","quantity":1,"unit":"l","location":"Kühlschrank"}]}';
  BEGIN
    PERFORM public.register_receipt_purchase(hid,weighted_op,jsonb_set(weighted_request,'{items,0,quantity}','0.45'));
    RAISE EXCEPTION 'Expected incompatible measured quantity rejection';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  PERFORM public.register_receipt_purchase(hid,weighted_op,weighted_request);
  SELECT data INTO current_data FROM public.household_items WHERE household_id=hid AND id='milk-stock';
  IF current_data->'closed' IS DISTINCT FROM '8'::jsonb THEN RAISE EXCEPTION 'Measurement became incorrect pack count'; END IF;

  -- Newly reviewed weighted items use their explicit measured size for one pack.
  new_request := '{"retailer":"REWE","date":"2026-12-12","totalCents":135,"items":[
    {"description":"Fictional pepper","sourceDescription":"PAPRIKA","kind":"product","amountCents":135,"destination":"new","quantity":0.45,"unit":"kg","location":"Kühlschrank"}]}';
  PERFORM public.register_receipt_purchase(hid,new_op,new_request);
  SELECT data INTO STRICT current_data FROM public.household_items WHERE household_id=hid AND kind='catalog' AND data->>'name'='Fictional pepper';
  IF current_data->'packSize' IS DISTINCT FROM '450'::jsonb OR current_data->>'unit' IS DISTINCT FROM 'g' THEN RAISE EXCEPTION 'Incorrect weighted catalog entry'; END IF;
  SELECT data INTO STRICT current_data FROM public.household_items WHERE household_id=hid AND kind='stock' AND data->>'name'='Fictional pepper';
  IF current_data->'closed' IS DISTINCT FROM '1'::jsonb THEN RAISE EXCEPTION 'Incorrect new weighted stock'; END IF;
  IF NOT current_data @> '{
    "packSize":450,
    "packUnit":"g",
    "openedRemaining":null,
    "remainingEstimated":false
  }'::jsonb THEN
    RAISE EXCEPTION 'Measured receipt package metadata missing';
  END IF;
  -- Two lines for the same new product must share its catalog ID and stock.
  new_request := '{"retailer":"REWE","date":"2026-12-12","totalCents":350,"items":[
    {"description":"Fictional beans","sourceDescription":"BOHNEN","kind":"product","amountCents":100,"destination":"new","quantity":1,"unit":"Dosen","location":"Kühlschrank"},
    {"description":"fictional  beans","sourceDescription":"BOHNEN","kind":"product","amountCents":250,"destination":"new","quantity":2,"unit":"Dosen","location":"Kühlschrank"}]}';
  PERFORM public.register_receipt_purchase(hid,repeated_new_op,new_request);

  SELECT data INTO STRICT current_data
  FROM public.household_items
  WHERE household_id=hid
    AND kind='stock'
    AND data->>'name'='Fictional beans';

  IF NOT current_data @> '{
    "closed":3,
    "packSize":null,
    "packUnit":null,
    "openedRemaining":null,
    "remainingEstimated":false
  }'::jsonb THEN
    RAISE EXCEPTION
      'Unmeasured receipt product has incorrect metadata';
  END IF;

  SELECT data INTO STRICT current_data
  FROM public.household_items
  WHERE household_id=hid
    AND kind='catalog'
    AND data->>'name'='Fictional beans';

  IF current_data->'packSizeKnown'
     IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION
      'Synthetic catalog package size was not marked';
  END IF;

  IF public._normalize_catalog_package(current_data)
     IS DISTINCT FROM
       '{"packSize":null,"packUnit":null}'::jsonb THEN
    RAISE EXCEPTION
      'Synthetic package size was treated as physical content';
  END IF;
  SELECT count(*) INTO n FROM public.household_items WHERE household_id=hid AND kind='catalog'
    AND lower(regexp_replace(data->>'name','[[:space:]]+',' ','g'))='fictional beans';
  IF n<>1 THEN RAISE EXCEPTION 'Repeated new receipt product created duplicate catalog records'; END IF;
  SELECT data INTO STRICT current_data FROM public.household_items WHERE household_id=hid AND kind='catalog' AND data->>'name'='Fictional beans';
  IF jsonb_array_length(current_data->'priceHistory') IS DISTINCT FROM 2
    OR current_data->'receiptAliases' IS DISTINCT FROM '[{"retailer":"REWE","description":"bohnen"}]'::jsonb THEN
    RAISE EXCEPTION 'Repeated new product lost price observations or alias'; END IF;
  SELECT data INTO STRICT current_data FROM public.household_items WHERE household_id=hid AND kind='stock' AND data->>'name'='Fictional beans';
  IF current_data->'closed' IS DISTINCT FROM '3'::jsonb THEN RAISE EXCEPTION 'Repeated new stock was not consolidated'; END IF;
  PERFORM public.register_receipt_purchase(hid,repeated_new_op,new_request);

  SELECT data INTO STRICT current_data FROM public.household_items WHERE household_id=hid AND kind='stock' AND data->>'name'='Fictional beans';
  IF current_data->'closed' IS DISTINCT FROM '3'::jsonb THEN RAISE EXCEPTION 'Repeated new product replay changed stock'; END IF;

  SELECT data INTO current_data FROM public.household_items WHERE household_id=other_hid AND id='milk';
  IF current_data->'priceHistory' IS DISTINCT FROM '[]'::jsonb OR current_data ? 'receiptAliases' THEN RAISE EXCEPTION 'Cross-household mutation'; END IF;
  RAISE NOTICE 'RECEIPT-01 atomic receipt checks passed';
END;
$$;
-- Force deferred shopping checks to execute before rollback.
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
SELECT 'PASS: RECEIPT-01 atomic receipt and RECIPE-03 package checks' AS result;
