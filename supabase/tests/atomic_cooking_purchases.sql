-- DB-03: run ONLY in the dedicated test project's SQL Editor.
-- Disposable household and simulated JWT claims; all rows and DDL are rolled back.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION pg_temp.db03_reject_workflow_log() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind='log' AND NEW.household_id::text=current_setting('db03.workflow_household',true)
     AND current_setting('db03.reject_workflow_log',true)='on' THEN
    RAISE EXCEPTION 'DB03 injected workflow movement failure' USING ERRCODE='P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER db03_reject_workflow_log BEFORE INSERT ON public.household_items
FOR EACH ROW EXECUTE FUNCTION pg_temp.db03_reject_workflow_log();
DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  fail_op uuid := gen_random_uuid();
  purchase_op uuid := gen_random_uuid();
  shopping_op uuid := gen_random_uuid();
  cook jsonb := '{"id":"cook:1","slot":1,"mealId":"meal","name":"Fictional stew","instanceId":"first"}';
  cook2 jsonb := '{"id":"cook:2","slot":2,"mealId":"meal","name":"Fictional stew","instanceId":"second"}';
  shopping jsonb := '{"id":"auto:stock","stockId":"stock","name":"Fictional beans","qty":2,"done":false,"auto":true}';
  observation jsonb := '{"date":"2026-01-01","price":2,"size":500,"shop":"Rewe"}';
  cook_request jsonb;
  purchase_request jsonb;
  shopping_request jsonb;
  result jsonb;
  actual jsonb;
  actual_count bigint;
  stock_sum numeric;
  signature text;
BEGIN
  FOREACH signature IN ARRAY ARRAY['public.complete_cooking(uuid,uuid,jsonb)', 'public.register_purchase(uuid,uuid,jsonb)', 'public.set_shopping_done(uuid,uuid,jsonb)'] LOOP
    IF has_function_privilege('anon',signature,'EXECUTE') OR has_function_privilege('service_role',signature,'EXECUTE')
       OR NOT has_function_privilege('authenticated',signature,'EXECUTE') THEN RAISE EXCEPTION 'Unexpected privileges: %',signature; END IF;
  END LOOP;
  IF has_function_privilege('authenticated','public._apply_inventory_workflow(uuid,uuid,text,jsonb)','EXECUTE')
     OR has_function_privilege('authenticated','public._inventory_workflow_movement(uuid,text,jsonb,text,numeric,text,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Internal helper exposed';
  END IF;
  SELECT id INTO STRICT actor FROM auth.users LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('db03.workflow_household',hid::text,true);
  PERFORM set_config('db03.reject_workflow_log','off',true);
  INSERT INTO public.households(id,name,join_code,created_by) VALUES(hid,'DB03 disposable workflow tests',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'stock','stock','{"id":"stock","name":"Fictional beans","location":"Schrank 1","unit":"Dosen","closed":3,"opened":1,"packSize":250,"packUnit":"g","openedRemaining":150,"remainingEstimated":true}'),
    (hid,'meal','meal','{"id":"meal","name":"Fictional stew","date":"2026-01-01","portions":9,"small":2,"ingredients":[{"stockId":"stock","name":"Fictional beans","qty":3}]}'),
    (hid,'cook:1','cook',cook), (hid,'cook:2','cook',cook2), (hid,'auto:stock','shopping',shopping),
    (hid,'product','catalog',jsonb_build_object('id','product','name','Fictional beans','defaultLocation','Schrank 1','packSize',250,'unit','g','usualPrice',2,'priceHistory',jsonb_build_array(observation))),
    (hid,'new-product','catalog',jsonb_build_object('id','new-product','name','Fictional rice','defaultLocation','Schrank 1','packSize',500,'usualPrice',3,'priceHistory',jsonb_build_array(observation)));
  cook_request := jsonb_build_object('cook',cook,'medium',2,'small',1);
  purchase_request := jsonb_build_object('productId','product','shop','Rewe','qty',2,'observation',observation);
  shopping_request := jsonb_build_object('shopping',shopping,'done',true);

  -- A failed movement must leave recipe, ingredients, slot and ledger unchanged.
  PERFORM set_config('db03.reject_workflow_log','on',true);
  BEGIN
    PERFORM public.complete_cooking(hid,fail_op,cook_request);
    RAISE EXCEPTION 'Expected workflow failure';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'DB03 injected workflow movement failure' THEN RAISE; END IF;
  END;
  PERFORM set_config('db03.reject_workflow_log','off',true);
  IF EXISTS(SELECT 1 FROM public.inventory_operations WHERE household_id=hid AND operation_id=fail_op)
     OR NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id='cook:1') THEN RAISE EXCEPTION 'Failed cooking was not rolled back'; END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='meal';
  IF actual->>'portions' IS DISTINCT FROM '9' THEN RAISE EXCEPTION 'Failed cooking changed portions'; END IF;

  result := public.complete_cooking(hid,op,cook_request);
  IF result->>'action' IS DISTINCT FROM 'complete_cooking' OR result->'missing' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'Cooking receipt incorrect'; END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='meal';
  IF (actual->>'portions')::numeric IS DISTINCT FROM 12::numeric OR (actual->>'small')::numeric IS DISTINCT FROM 3::numeric THEN RAISE EXCEPTION 'Cooking portions incorrect'; END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='stock';
  IF (actual->>'closed')::numeric IS DISTINCT FROM 1::numeric OR (actual->>'opened')::numeric IS DISTINCT FROM 0::numeric THEN RAISE EXCEPTION 'Ingredient deduction incorrect'; END IF;
  IF actual->'openedRemaining' IS DISTINCT FROM 'null'::jsonb OR actual->'remainingEstimated' IS DISTINCT FROM 'false'::jsonb OR actual->'packSize' IS DISTINCT FROM '250'::jsonb THEN RAISE EXCEPTION 'Cooking left stale package remainder'; END IF;
  IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id='cook:1') THEN RAISE EXCEPTION 'Cook slot not removed'; END IF;
  result := public.complete_cooking(hid,op,cook_request);
  IF result->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Cooking replay failed'; END IF;
  BEGIN
    PERFORM public.complete_cooking(hid,gen_random_uuid(),cook_request);
    RAISE EXCEPTION 'Duplicate cooking slot accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.complete_cooking(hid,op,cook_request||'{"small":2}'::jsonb);
    RAISE EXCEPTION 'Changed payload accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  SELECT count(*) INTO actual_count FROM public.household_items WHERE household_id=hid AND kind='log';
  IF actual_count<>2 THEN RAISE EXCEPTION 'Duplicate cooking movements'; END IF;
  result := public.complete_cooking(hid,gen_random_uuid(),jsonb_build_object('cook',cook2,'medium',0,'small',0));
  IF (result#>>'{missing,0,qty}')::numeric IS DISTINCT FROM 2::numeric THEN RAISE EXCEPTION 'Ingredient shortfall not returned'; END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='stock';
  IF (actual->>'closed')::numeric IS DISTINCT FROM 0::numeric THEN RAISE EXCEPTION 'Partial deduction incorrect'; END IF;

  -- Existing stock purchase, price scaling, replay, and creation of new stock.
  result := public.register_purchase(hid,purchase_op,purchase_request);
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='purchase:'||purchase_op::text;
  IF (actual->>'price')::numeric IS DISTINCT FROM 1::numeric OR (actual->>'saving')::numeric IS DISTINCT FROM 2::numeric THEN RAISE EXCEPTION 'Price conversion incorrect'; END IF;
  result := public.register_purchase(hid,purchase_op,purchase_request);
  IF result->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Purchase replay failed'; END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='stock';
  IF (actual->>'closed')::numeric IS DISTINCT FROM 2::numeric THEN RAISE EXCEPTION 'Purchase duplicated or lost'; END IF;
  BEGIN
    PERFORM public.register_purchase(hid,gen_random_uuid(),purchase_request||'{"qty":0}'::jsonb);
    RAISE EXCEPTION 'Zero purchase accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.register_purchase(hid,gen_random_uuid(),purchase_request||'{"observation":{"price":99}}'::jsonb);
    RAISE EXCEPTION 'Changed price accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM public.register_purchase(hid,gen_random_uuid(),purchase_request||'{"productId":"new-product","qty":3}'::jsonb);
  PERFORM public.register_purchase(hid,gen_random_uuid(),purchase_request||'{"productId":"new-product","qty":2}'::jsonb);
  SELECT count(*),sum((data->>'closed')::numeric) INTO actual_count,stock_sum FROM public.household_items
    WHERE household_id=hid AND kind='stock' AND data->>'name'='Fictional rice';
  IF actual_count<>1 OR stock_sum IS DISTINCT FROM 5::numeric THEN RAISE EXCEPTION 'New stock creation not consolidated'; END IF;

  PERFORM set_config('db03.reject_workflow_log','on',true);
  BEGIN
    PERFORM public.register_purchase(hid,fail_op,purchase_request);
    RAISE EXCEPTION 'Expected workflow failure';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'DB03 injected workflow movement failure' THEN RAISE; END IF;
  END;
  PERFORM set_config('db03.reject_workflow_log','off',true);
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='stock';
  IF (actual->>'closed')::numeric IS DISTINCT FROM 2::numeric OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id='purchase:'||fail_op::text)
     OR EXISTS(SELECT 1 FROM public.inventory_operations WHERE household_id=hid AND operation_id=fail_op) THEN RAISE EXCEPTION 'Failed purchase was not rolled back'; END IF;

  result := public.set_shopping_done(hid,shopping_op,shopping_request);
  result := public.set_shopping_done(hid,shopping_op,shopping_request);
  IF result->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Shopping replay failed'; END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='stock';
  IF (actual->>'closed')::numeric IS DISTINCT FROM 4::numeric THEN RAISE EXCEPTION 'Shopping quantity incorrect'; END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='auto:stock';
  IF actual->'done' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Shopping completion not stored'; END IF;
  BEGIN
    PERFORM public.set_shopping_done(hid,gen_random_uuid(),shopping_request);
    RAISE EXCEPTION 'Stale shopping entry accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM public.set_shopping_done(hid,gen_random_uuid(),jsonb_build_object('shopping',actual,'done',false));
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id='stock';
  IF (actual->>'closed')::numeric IS DISTINCT FROM 2::numeric THEN RAISE EXCEPTION 'Shopping undo incorrect'; END IF;

  PERFORM set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  BEGIN
    PERFORM public.register_purchase(hid,gen_random_uuid(),purchase_request);
    RAISE EXCEPTION 'Nonmember purchase accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.complete_cooking(hid,op,cook_request);
    RAISE EXCEPTION 'Nonmember replay accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.set_shopping_done(hid,gen_random_uuid(),shopping_request);
    RAISE EXCEPTION 'Nonmember shopping accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'DB-03 cooking and purchases SQL checks passed';
END;
$$;
ROLLBACK;
SELECT 'DB-03 cooking and purchases SQL checks passed' AS result;
