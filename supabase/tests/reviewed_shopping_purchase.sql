-- BUG-143 (08A): run only in the isolated Supabase test project.
-- Existing fictional fixtures and trigger DDL are rolled back.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION pg_temp.reject_reviewed_movement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind='log' AND NEW.household_id::text=current_setting('reviewed_purchase.household',true)
    AND current_setting('reviewed_purchase.fail',true)='on' THEN
    RAISE EXCEPTION 'Injected movement failure' USING ERRCODE='P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER reject_reviewed_movement BEFORE INSERT ON public.household_items
FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_reviewed_movement();

DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  op2 uuid := gen_random_uuid();
  failure_op uuid := gen_random_uuid();
  new_stock_id text := 'reviewed-stock:'||op;
  req jsonb := '{"shopping":{"id":"list","name":"Beans","qty":2000,"unit":"g","done":false},
    "target":{"stockId":null,"name":"Beans","locationId":"shelf","unit":"Dosen","packSize":400,"packUnit":"g","expiry":""},"packages":2}';
  req2 jsonb;
  result_data jsonb;
BEGIN
  IF has_function_privilege('anon','public.confirm_reviewed_shopping_purchase(uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('service_role','public.confirm_reviewed_shopping_purchase(uuid,uuid,jsonb)','EXECUTE')
    OR NOT has_function_privilege('authenticated','public.confirm_reviewed_shopping_purchase(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected reviewed purchase RPC privileges';
  END IF;
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('reviewed_purchase.household',hid::text,true);
  PERFORM set_config('reviewed_purchase.fail','off',true);
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'Fictional reviewed purchase',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (other_hid,'Fictional foreign household',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'shelf','cat','{"id":"shelf","name":"Cans shelf"}'),
    (hid,'list','shopping','{"id":"list","name":"Beans","qty":2000,"unit":"g","done":false}'),
    (other_hid,'shelf','cat','{"id":"shelf","name":"Other shelf"}');
  BEGIN
    PERFORM public.confirm_reviewed_shopping_purchase(other_hid,gen_random_uuid(),req);
    RAISE EXCEPTION 'Expected household access denial';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.confirm_reviewed_shopping_purchase(hid,gen_random_uuid(),jsonb_set(req,'{target,packUnit}','"ml"'));
    RAISE EXCEPTION 'Expected incompatible package rejection';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- A failure after stock and shopping changes must roll back both and the ledger.
  PERFORM set_config('reviewed_purchase.fail','on',true);
  BEGIN
    PERFORM public.confirm_reviewed_shopping_purchase(hid,failure_op,req);
    RAISE EXCEPTION 'Expected injected failure' USING ERRCODE='XX000';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN NULL; END;
  PERFORM set_config('reviewed_purchase.fail','off',true);
  IF EXISTS(SELECT 1 FROM public.inventory_operations WHERE household_id=hid AND operation_id=failure_op)
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND kind IN ('stock','log'))
    OR (SELECT data->>'qty' FROM public.household_items WHERE household_id=hid AND id='list')::numeric<>2000 THEN
    RAISE EXCEPTION 'Failure did not roll back';
  END IF;

  result_data := public.confirm_reviewed_shopping_purchase(hid,op,req);
  IF result_data->'replayed' IS DISTINCT FROM 'false'::jsonb OR result_data->'remainingQuantity' IS DISTINCT FROM '1200'::jsonb
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id=new_stock_id) IS DISTINCT FROM '2'::jsonb
    OR (SELECT data->'qty' FROM public.household_items WHERE household_id=hid AND id='list') IS DISTINCT FROM '1200'::jsonb THEN
    RAISE EXCEPTION 'Partial purchase mismatch';
  END IF;
  result_data := public.confirm_reviewed_shopping_purchase(hid,op,req);
  IF result_data->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Expected replay'; END IF;
  BEGIN
    PERFORM public.confirm_reviewed_shopping_purchase(hid,op,jsonb_set(req,'{packages}','3'));
    RAISE EXCEPTION 'Expected operation conflict';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.confirm_reviewed_shopping_purchase(hid,gen_random_uuid(),req);
    RAISE EXCEPTION 'Expected stale shopping rejection';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  req2 := jsonb_set(jsonb_set(jsonb_set(req,'{shopping,qty}','1200'),'{target,stockId}',to_jsonb(new_stock_id)),'{packages}','3');
  result_data := public.confirm_reviewed_shopping_purchase(hid,op2,req2);
  IF result_data->'remainingQuantity' IS DISTINCT FROM '0'::jsonb
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id='list')
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id=new_stock_id) IS DISTINCT FROM '5'::jsonb
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log')<>2 THEN
    RAISE EXCEPTION 'Full fulfillment or idempotency mismatch';
  END IF;
  IF (public.confirm_reviewed_shopping_purchase(hid,op2,req2)->'replayed') IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'Replay after removal failed';
  END IF;
END;
$$;
SELECT 'PASS: BUG-143 reviewed shopping purchase (fixtures rolled back)' AS result;
ROLLBACK;
