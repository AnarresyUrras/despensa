-- PET-01: isolated test database only; all fictional fixtures roll back.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  foreign_hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  as_of date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  request jsonb;
  receipt jsonb;
  item jsonb;
  shopping_id text := 'restock:'||op::text;
  sid text;
BEGIN
  IF has_function_privilege('anon','public.add_restock_shopping_item(uuid,uuid,jsonb)','EXECUTE')
     OR has_function_privilege('service_role','public.add_restock_shopping_item(uuid,uuid,jsonb)','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.add_restock_shopping_item(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected restock shopping RPC privileges';
  END IF;
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'Fictional restock shopping',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (foreign_hid,'Foreign restock shopping',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  FOREACH sid IN ARRAY ARRAY['food','derived','manual','adequate'] LOOP
    INSERT INTO public.household_items(household_id,id,kind,data) VALUES(hid,sid,'stock',jsonb_build_object(
      'id',sid,'name','Fictional '||sid,'location','Pantry','unit','Dosen','closed',CASE WHEN sid='adequate' THEN 40 ELSE 12 END,
      'opened',0,'min',CASE WHEN sid='derived' THEN 20 ELSE 0 END));
    INSERT INTO public.inventory_consumption_rules(household_id,stock_id,start_date,quantity,interval_count,interval_unit,minimum_stock,stock_unit,enabled,notifications_enabled,processed_occurrences)
      VALUES(hid,sid,as_of,2,1,'day',12,'Dosen',true,true,0);
  END LOOP;
  SELECT jsonb_build_object('stockId','food','revision',revision) INTO request FROM public.inventory_consumption_rules WHERE household_id=hid AND stock_id='food';
  receipt := public.add_restock_shopping_item(hid,op,request);
  IF receipt->>'status' IS DISTINCT FROM 'added' OR receipt->'replayed' IS DISTINCT FROM 'false'::jsonb THEN RAISE EXCEPTION 'Restock request missing: %',receipt; END IF;
  SELECT data INTO STRICT item FROM public.household_items WHERE household_id=hid AND id=shopping_id;
  IF item->>'stockId'<>'food' OR item->>'unit'<>'Dosen' OR item->'qty'<>'2'::jsonb OR item->'done'<>'false'::jsonb THEN RAISE EXCEPTION 'Unexpected request: %',item; END IF;
  receipt := public.add_restock_shopping_item(hid,op,request);
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Replay not acknowledged'; END IF;
  receipt := public.add_restock_shopping_item(hid,gen_random_uuid(),request);
  IF receipt->>'status' IS DISTINCT FROM 'existing' OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='shopping' AND data->>'stockId'='food')<>1 THEN
    RAISE EXCEPTION 'Duplicate restock request';
  END IF;
  IF NOT public._shopping_decision_valid(hid,jsonb_build_object('checkedFor',shopping_id,'qty',2,'unit','Dosen')) THEN
    RAISE EXCEPTION 'Linked restock request cannot be checked';
  END IF;
  -- Purchase completes the linked item and books the quantity exactly once.
  PERFORM public.set_shopping_done(hid,gen_random_uuid(),jsonb_build_object('shopping',item,'done',true));
  IF (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='food') IS DISTINCT FROM '14'::jsonb
    OR (SELECT data->'done' FROM public.household_items WHERE household_id=hid AND id=shopping_id) IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'Restock purchase did not update inventory';
  END IF;
  -- An existing derived requirement is not materialized. An explicit request
  -- can restore an earlier dismissal, preserving the existing quantity.
  SELECT jsonb_build_object('stockId','derived','revision',revision) INTO request FROM public.inventory_consumption_rules WHERE household_id=hid AND stock_id='derived';
  receipt := public.add_restock_shopping_item(hid,gen_random_uuid(),request);
  IF receipt->>'status' IS DISTINCT FROM 'existing' THEN RAISE EXCEPTION 'Derived requirement duplicated'; END IF;
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES(hid,'dismiss:auto:derived','shopping',
    jsonb_build_object('id','dismiss:auto:derived','dismissalFor','auto:derived','name','Fictional derived','qty',1,'auto',true,'done',false,'dismissedUntil',extract(epoch FROM statement_timestamp())*1000+86400000));
  receipt := public.add_restock_shopping_item(hid,gen_random_uuid(),request);
  IF receipt->>'status' IS DISTINCT FROM 'restored' OR EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid AND id='dismiss:auto:derived') THEN RAISE EXCEPTION 'Dismissed need not restored'; END IF;
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES(hid,'manual-entry','shopping','{"id":"manual-entry","name":" fictional MANUAL ","qty":5,"done":false}');
  SELECT jsonb_build_object('stockId','manual','revision',revision) INTO request FROM public.inventory_consumption_rules WHERE household_id=hid AND stock_id='manual';
  receipt := public.add_restock_shopping_item(hid,gen_random_uuid(),request);
  IF receipt->>'status' IS DISTINCT FROM 'existing' OR (SELECT data->'qty' FROM public.household_items WHERE household_id=hid AND id='manual-entry') IS DISTINCT FROM '5'::jsonb THEN RAISE EXCEPTION 'Manual entry was overwritten'; END IF;
  SELECT jsonb_build_object('stockId','adequate','revision',revision) INTO request FROM public.inventory_consumption_rules WHERE household_id=hid AND stock_id='adequate';
  BEGIN
    PERFORM public.add_restock_shopping_item(hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Accepted stale restock warning';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  BEGIN
    PERFORM public.add_restock_shopping_item(foreign_hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Accepted foreign household';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  -- Unit changes invalidate a previously added request instead of silently
  -- applying its original quantity to a different measurement unit.
  SELECT jsonb_build_object('stockId','food','revision',revision) INTO request FROM public.inventory_consumption_rules WHERE household_id=hid AND stock_id='food';
  receipt := public.add_restock_shopping_item(hid,gen_random_uuid(),request);
  SELECT data INTO STRICT item FROM public.household_items WHERE household_id=hid AND id=receipt#>>'{records,1,id}';
  UPDATE public.household_items SET data=jsonb_set(data,'{unit}','"kg"') WHERE household_id=hid AND id='food';
  BEGIN
    PERFORM public.set_shopping_done(hid,gen_random_uuid(),jsonb_build_object('shopping',item,'done',true));
    RAISE EXCEPTION 'Accepted purchase with stale unit';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  IF (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='food') IS DISTINCT FROM '14'::jsonb THEN RAISE EXCEPTION 'Rejected purchase changed stock'; END IF;
END;
$$;
ROLLBACK;
SELECT 'PASS: PET-01 restock shopping (fixtures rolled back)' AS result;
