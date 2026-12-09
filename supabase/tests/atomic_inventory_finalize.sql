-- DB-03: run ONLY in the test project. The complete fixture and trigger roll back.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION pg_temp.db03_finalize_reject_log() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind='log' AND NEW.household_id::text=current_setting('db03.final_household',true)
     AND current_setting('db03.final_reject',true)='on' THEN
    RAISE EXCEPTION 'DB03 injected final movement failure';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER db03_finalize_reject_log BEFORE INSERT ON public.household_items
FOR EACH ROW EXECUTE FUNCTION pg_temp.db03_finalize_reject_log();
DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  failed_op uuid := gen_random_uuid();
  new_stock jsonb := '{"id":"new-stock","name":"Fictional beans","location":"Schrank 1","closed":3,"opened":1,"min":0,"unit":"Dosen"}';
  new_meal jsonb := '{"id":"new-meal","name":"Fictional cooked dish","date":"2026-01-01","portions":2,"small":1,"ingredients":[{"stockId":"stock","name":"Fictional rice","qty":2}]}';
  current_row jsonb;
  receipt jsonb;
  req jsonb;
  signature text;
  n numeric;
BEGIN
  FOREACH signature IN ARRAY ARRAY['public.recook_meal(uuid,uuid,jsonb)', 'public.create_cooked_meal(uuid,uuid,jsonb)',
      'public.edit_inventory_item(uuid,uuid,jsonb)', 'public.delete_inventory_item(uuid,uuid,jsonb)',
      'public.create_stock(uuid,uuid,jsonb)', 'public.add_catalog_stock(uuid,uuid,jsonb)'] LOOP
    IF has_function_privilege('anon',signature,'EXECUTE') OR has_function_privilege('service_role',signature,'EXECUTE')
       OR NOT has_function_privilege('authenticated',signature,'EXECUTE') THEN RAISE EXCEPTION 'Unexpected grants: %',signature; END IF;
  END LOOP;
  IF has_function_privilege('authenticated','public._apply_inventory_workflow(uuid,uuid,text,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Internal helper exposed';
  END IF;
  SELECT id INTO STRICT actor FROM auth.users LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('db03.final_household',hid::text,true);
  PERFORM set_config('db03.final_reject','off',true);
  INSERT INTO public.households(id,name,join_code,created_by) VALUES(hid,'DB03 disposable final tests',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'stock','stock','{"id":"stock","name":"Fictional rice","location":"Schrank 1","unit":"Packungen","closed":5,"opened":1}'),
    (hid,'meal','meal','{"id":"meal","name":"Fictional stew","date":"2026-01-01","portions":0,"ingredients":[{"stockId":"stock","name":"Fictional rice","qty":2}]}'),
    (hid,'catalog','catalog','{"id":"catalog","name":"Fictional beans","defaultLocation":"Schrank 1"}');

  -- Failed new meal and its ledger, quantities and history all roll back.
  PERFORM set_config('db03.final_reject','on',true);
  BEGIN
    PERFORM public.create_cooked_meal(hid,failed_op,jsonb_build_object('meal',new_meal));
    RAISE EXCEPTION 'Expected movement failure';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'DB03 injected final movement failure' THEN RAISE; END IF;
  END;
  PERFORM set_config('db03.final_reject','off',true);
  IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id='new-meal') OR
     EXISTS(SELECT 1 FROM public.inventory_operations WHERE household_id=hid AND operation_id=failed_op) THEN
    RAISE EXCEPTION 'Failed creation persisted';
  END IF;
  SELECT data INTO current_row FROM public.household_items WHERE household_id=hid AND id='stock';
  IF (current_row->>'closed')::numeric<>5 OR (current_row->>'opened')::numeric<>1 THEN RAISE EXCEPTION 'Failed creation deducted ingredients'; END IF;

  req := jsonb_build_object('meal',new_meal);
  PERFORM public.create_cooked_meal(hid,op,req);
  receipt := public.create_cooked_meal(hid,op,req);
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'New meal replay failed'; END IF;
  SELECT data INTO current_row FROM public.household_items WHERE household_id=hid AND id='new-meal';
  IF (current_row->>'portions')::numeric IS DISTINCT FROM 2::numeric OR current_row->>'date'<>'2026-01-01' THEN RAISE EXCEPTION 'Created meal quantities or date incorrect'; END IF;
  SELECT data INTO current_row FROM public.household_items WHERE household_id=hid AND id='stock';
  IF (current_row->>'closed')::numeric IS DISTINCT FROM 4::numeric OR (current_row->>'opened')::numeric IS DISTINCT FROM 0::numeric THEN RAISE EXCEPTION 'Creation ingredient deduction incorrect'; END IF;
  BEGIN
    PERFORM public.create_cooked_meal(hid,gen_random_uuid(),req);
    RAISE EXCEPTION 'Duplicate meal ID accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  req := '{"mealId":"meal","medium":3,"small":1}';
  op := gen_random_uuid();
  PERFORM public.recook_meal(hid,op,req);
  receipt := public.recook_meal(hid,op,req);
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Recook replay failed'; END IF;
  BEGIN
    PERFORM public.recook_meal(hid,gen_random_uuid(),req);
    RAISE EXCEPTION 'Nonempty meal recooked';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  SELECT data INTO current_row FROM public.household_items WHERE household_id=hid AND id='meal';
  IF (current_row->>'portions')::numeric IS DISTINCT FROM 4::numeric OR (current_row->>'small')::numeric IS DISTINCT FROM 1::numeric THEN RAISE EXCEPTION 'Recook quantities incorrect'; END IF;
  SELECT data INTO current_row FROM public.household_items WHERE household_id=hid AND id='stock';
  IF (current_row->>'closed')::numeric IS DISTINCT FROM 2::numeric THEN RAISE EXCEPTION 'Recook ingredients incorrect'; END IF;

  -- Stale absolute corrections fail rather than undoing someone else's consumption.
  req := '{"id":"stock","kind":"stock","expected":{"closed":4,"opened":0},"changes":{"closed":6}}';
  BEGIN
    PERFORM public.edit_inventory_item(hid,gen_random_uuid(),req);
    RAISE EXCEPTION 'Stale stock edit accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  req := '{"id":"stock","kind":"stock","expected":{"closed":2,"opened":0,"notes":""},"changes":{"closed":3,"notes":"Checked"}}';
  op := gen_random_uuid();
  PERFORM public.edit_inventory_item(hid,op,req);
  receipt := public.edit_inventory_item(hid,op,req);
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Edit replay failed'; END IF;
  SELECT data INTO current_row FROM public.household_items WHERE household_id=hid AND id='stock';
  IF (current_row->>'closed')::numeric IS DISTINCT FROM 3::numeric OR current_row->>'notes' IS DISTINCT FROM 'Checked' THEN RAISE EXCEPTION 'Edit result incorrect'; END IF;
  BEGIN
    PERFORM public.edit_inventory_item(hid,gen_random_uuid(),'{"id":"meal","kind":"meal","expected":{"portions":4,"small":1},"changes":{"small":5}}');
    RAISE EXCEPTION 'Invalid portion edit accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- Stale deletion fails; confirmed deletion and history share one transaction.
  req := '{"id":"stock","kind":"stock","expected":{"closed":2,"opened":0}}';
  BEGIN
    PERFORM public.delete_inventory_item(hid,gen_random_uuid(),req);
    RAISE EXCEPTION 'Stale stock delete accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  req := '{"id":"stock","kind":"stock","expected":{"closed":3,"opened":0}}';
  op := gen_random_uuid();
  PERFORM public.delete_inventory_item(hid,op,req);
  receipt := public.delete_inventory_item(hid,op,req);
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id='stock') THEN RAISE EXCEPTION 'Deletion replay failed'; END IF;

  req := jsonb_build_object('stock',new_stock);
  op := gen_random_uuid();
  PERFORM public.create_stock(hid,op,req);
  receipt := public.create_stock(hid,op,req);
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'New stock replay failed'; END IF;
  op := gen_random_uuid();
  PERFORM public.add_catalog_stock(hid,op,'{"productId":"catalog"}');
  PERFORM public.add_catalog_stock(hid,op,'{"productId":"catalog"}');
  SELECT sum((data->>'closed')::numeric) INTO n FROM public.household_items WHERE household_id=hid AND kind='stock' AND data->>'name'='Fictional beans';
  IF n IS DISTINCT FROM 4::numeric THEN RAISE EXCEPTION 'Catalog addition duplicated or lost'; END IF;
  PERFORM set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  BEGIN
    PERFORM public.create_stock(hid,gen_random_uuid(),req);
    RAISE EXCEPTION 'Unauthorized creation accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'DB-03 final inventory SQL checks passed';
END;
$$;
ROLLBACK;
SELECT 'DB-03 final inventory SQL checks passed' AS result;
