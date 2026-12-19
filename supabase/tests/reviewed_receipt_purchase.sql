-- BUG-143 (09): disposable Supabase test project only; all fictional fixtures
-- and trigger DDL are rolled back. Run after the reviewed receipt migration.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION pg_temp.reject_receipt_expense() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind='purchase' AND NEW.household_id::text=current_setting('reviewed_receipt.household',true)
    AND current_setting('reviewed_receipt.fail',true)='on' THEN
    RAISE EXCEPTION 'Injected expense failure' USING ERRCODE='P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER reject_receipt_expense BEFORE INSERT ON public.household_items
FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_receipt_expense();

DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  failed_op uuid := gen_random_uuid();
  result_data jsonb;
  req jsonb := '{
    "retailer":"REWE","date":"2026-12-17","totalCents":800,"items":[
      {"description":"Beans","sourceDescription":"BEANS","kind":"product","amountCents":300,"destination":"stock",
       "target":{"stockId":"beans","name":"Beans","locationId":"shelf","unit":"Dosen","packSize":400,"packUnit":"g","expiry":""},
       "packages":2,"shopping":{"id":"list","name":"Beans","qty":2000,"unit":"g","done":false}},
      {"description":"Rice","sourceDescription":"RICE","kind":"product","amountCents":250,"destination":"stock",
       "target":{"stockId":null,"name":"Rice","locationId":"shelf","unit":"Packungen","packSize":500,"packUnit":"g","expiry":""},
       "packages":1,"shopping":null},
      {"description":"Beans","sourceDescription":"BEANS","kind":"product","amountCents":300,"destination":"stock",
       "target":{"stockId":"beans","name":"Beans","locationId":"shelf","unit":"Dosen","packSize":400,"packUnit":"g","expiry":""},
       "packages":3,"shopping":{"id":"list","name":"Beans","qty":2000,"unit":"g","done":false}},
      {"description":"Discount","sourceDescription":"DISCOUNT","kind":"discount","amountCents":-50,"destination":"expense"}
    ]}';
  partial_req jsonb;
  legacy_req jsonb;
  automatic_req jsonb;
BEGIN
  IF has_function_privilege('anon','public.register_reviewed_receipt_purchase(uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('service_role','public.register_reviewed_receipt_purchase(uuid,uuid,jsonb)','EXECUTE')
    OR NOT has_function_privilege('authenticated','public.register_reviewed_receipt_purchase(uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('authenticated','public._credit_reviewed_purchase_line(uuid,text,text,jsonb,jsonb,jsonb,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected reviewed receipt privileges';
  END IF;
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('reviewed_receipt.household',hid::text,true);
  PERFORM set_config('reviewed_receipt.fail','off',true);
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'Fictional reviewed receipt',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (other_hid,'Fictional foreign receipt',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'shelf','cat','{"id":"shelf","name":"Cans shelf"}'),
    (hid,'beans','stock','{"id":"beans","name":"Beans","location":"Cans shelf","unit":"Dosen","packSize":400,"packUnit":"g","closed":1,"opened":0,"min":0}'),
    (hid,'list','shopping','{"id":"list","name":"Beans","qty":2000,"unit":"g","done":false}'),
    (hid,'unrelated','shopping','{"id":"unrelated","name":"Milk","qty":1,"unit":"Packungen","done":false}');
  BEGIN
    PERFORM public.register_reviewed_receipt_purchase(other_hid,gen_random_uuid(),req);
    RAISE EXCEPTION 'Expected household access denial';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.register_reviewed_receipt_purchase(hid,gen_random_uuid(),jsonb_set(req,'{items,2,target,packSize}','500'));
    RAISE EXCEPTION 'Expected conflicting allocation rejection';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.register_reviewed_receipt_purchase(hid,gen_random_uuid(),jsonb_set(req,'{items,2,packages}','0'));
    RAISE EXCEPTION 'Expected invalid quantity rejection';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- Failure on the final expense must roll back *all* earlier stock/shopping
  -- changes, movements and the idempotency ledger.
  PERFORM set_config('reviewed_receipt.fail','on',true);
  BEGIN
    PERFORM public.register_reviewed_receipt_purchase(hid,failed_op,req);
    RAISE EXCEPTION 'Expected injected failure' USING ERRCODE='XX000';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN NULL; END;
  PERFORM set_config('reviewed_receipt.fail','off',true);
  IF EXISTS(SELECT 1 FROM public.inventory_operations WHERE household_id=hid AND operation_id=failed_op)
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND kind IN ('log','purchase','catalog'))
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='beans') IS DISTINCT FROM '1'::jsonb
    OR (SELECT data->'qty' FROM public.household_items WHERE household_id=hid AND id='list') IS DISTINCT FROM '2000'::jsonb
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='stock')<>1 THEN
    RAISE EXCEPTION 'Failed receipt was not rolled back';
  END IF;

  -- Reduce rather than remove the requirement when the receipt is partial.
  partial_req := jsonb_set(req #- '{items,2}','{totalCents}','500');
  BEGIN
    PERFORM public.register_reviewed_receipt_purchase(hid,gen_random_uuid(),jsonb_set(partial_req,'{items,0,shopping,qty}','1600'));
    RAISE EXCEPTION 'Expected stale shopping rejection';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  -- Roll back the successful partial case before running the full grouped case.
  BEGIN
    result_data := public.register_reviewed_receipt_purchase(hid,gen_random_uuid(),partial_req);
    IF (SELECT data->'qty' FROM public.household_items WHERE household_id=hid AND id='list') IS DISTINCT FROM '1200'::jsonb
      OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='beans') IS DISTINCT FROM '3'::jsonb THEN
      RAISE EXCEPTION 'Partial receipt fulfillment mismatch';
    END IF;
    RAISE EXCEPTION 'Rollback partial case' USING ERRCODE='P0002';
  EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL; END;

  result_data := public.register_reviewed_receipt_purchase(hid,op,req);
  IF result_data->>'action' IS DISTINCT FROM 'register_reviewed_receipt_purchase'
    OR result_data->'replayed' IS DISTINCT FROM 'false'::jsonb
    OR jsonb_array_length(result_data->'lineResults')<>2
    OR NOT (result_data->'lineResults' @> '[{"line":1,"addedPackages":5,"remainingQuantity":0},{"line":2,"addedPackages":1,"remainingQuantity":null}]')
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='beans') IS DISTINCT FROM '6'::jsonb
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='reviewed-stock:'||op||':2') IS DISTINCT FROM '1'::jsonb
    OR (SELECT data->'price' FROM public.household_items WHERE household_id=hid AND id='receipt:'||op) IS DISTINCT FROM '8'::jsonb
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id='list')
    OR NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id='unrelated')
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND kind='catalog') THEN
    RAISE EXCEPTION 'Full receipt fulfillment mismatch';
  END IF;
  IF (public.register_reviewed_receipt_purchase(hid,op,req)->'replayed') IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'Expected replay';
  END IF;
  BEGIN
    PERFORM public.register_reviewed_receipt_purchase(hid,gen_random_uuid(),req);
    RAISE EXCEPTION 'Expected duplicate receipt rejection';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  -- Old queued clients and new clients share the receipt fingerprint family.
  SELECT jsonb_set(req,'{items}',jsonb_agg(
    jsonb_set(value - ARRAY['shopping','target','packages'],'{destination}','"expense"')
    ORDER BY ordinality)) INTO legacy_req
    FROM jsonb_array_elements(req->'items') WITH ORDINALITY;
  BEGIN
    PERFORM public.register_receipt_purchase(hid,gen_random_uuid(),legacy_req);
    RAISE EXCEPTION 'Legacy receipt failed to detect a reviewed receipt';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  IF (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='purchase')<>1
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log')<>2 THEN
    RAISE EXCEPTION 'Receipt replay duplicated writes';
  END IF;

  -- A legacy receipt recorded first also blocks a reviewed receipt with the
  -- same content. Use a distinct day and expense-only lines to isolate this.
  legacy_req := jsonb_set(legacy_req,'{date}','"2026-12-16"');
  PERFORM public.register_receipt_purchase(hid,gen_random_uuid(),legacy_req);
  BEGIN
    PERFORM public.register_reviewed_receipt_purchase(hid,gen_random_uuid(),legacy_req);
    RAISE EXCEPTION 'Reviewed receipt failed to detect a legacy receipt';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;

  -- An automatic restock requirement is derived from stock, not materialized
  -- as a manual remainder. The explicit checked decision is cleared.
  UPDATE public.household_items SET data=jsonb_set(data,'{min}','10')
    WHERE household_id=hid AND id='beans';
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'check:auto:beans','shopping','{"id":"check:auto:beans","checkedFor":"auto:beans","name":"Beans","qty":4,"unit":"Dosen","auto":true,"done":false,"decisionToken":"fixture-token"}');
  automatic_req := jsonb_build_object('retailer','REWE','date','2026-12-15','totalCents',300,'items',
    jsonb_build_array(jsonb_set(req->'items'->0,'{shopping}',
      '{"id":"auto:beans","name":"Beans","qty":4,"unit":"Dosen","done":false,"stockId":"beans","automatic":true}')));
  result_data := public.register_reviewed_receipt_purchase(hid,gen_random_uuid(),automatic_req);
  IF NOT (result_data->'lineResults' @> '[{"line":1,"addedPackages":2,"remainingQuantity":2}]')
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='beans') IS DISTINCT FROM '8'::jsonb
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id IN ('auto:beans','check:auto:beans'))
    OR NOT EXISTS(SELECT 1 FROM public._shopping_requirements_for_checks(hid) WHERE requirement_id='auto:beans' AND quantity=2) THEN
    RAISE EXCEPTION 'Automatic receipt fulfillment mismatch';
  END IF;
END;
$$;
SELECT 'PASS: BUG-143 reviewed receipt purchase (fixtures rolled back)' AS result;
ROLLBACK;
