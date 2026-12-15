-- PET-01: dedicated test database only, with a fictional authenticated test user.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  foreign_hid uuid := gen_random_uuid();
BEGIN
  IF public._consumption_due_occurrences('2024-01-31',1,'month','2024-02-28') <> 0
    OR public._consumption_due_occurrences('2024-01-31',1,'month','2024-02-29') <> 1
    OR public._consumption_due_occurrences('2024-01-31',1,'month','2024-03-30') <> 1
    OR public._consumption_due_occurrences('2024-01-31',1,'month','2024-03-31') <> 2
    OR public._consumption_due_occurrences('2026-03-23',1,'week','2026-03-30') <> 1
    OR public._consumption_due_occurrences('2026-01-01',2,'day','2026-01-06') <> 2
    OR public._consumption_due_occurrences('2026-01-01',1,'day','2025-12-31') <> 0
    OR public._consumption_due_occurrences('2026-01-01',9007199254740991,'month','2026-12-31') <> 0 THEN
    RAISE EXCEPTION 'Calendar contract failed';
  END IF;
  IF has_function_privilege('authenticated','public._consumption_due_occurrences(date,bigint,text,date)','EXECUTE')
    OR has_function_privilege('anon','public.save_inventory_consumption_rule(uuid,text,uuid,jsonb)','EXECUTE')
    OR has_table_privilege('authenticated','public.inventory_consumption_rules','UPDATE') THEN
    RAISE EXCEPTION 'Unexpected grants';
  END IF;
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  PERFORM set_config('pet01.hid',hid::text,true);
  PERFORM set_config('pet01.foreign_hid',foreign_hid::text,true);
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'Fictional pet fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (foreign_hid,'Foreign pet fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'pet-food','stock','{"id":"pet-food","name":"Fictional pet food","location":"Pantry","unit":"Dosen","closed":47,"opened":1,"min":0}'),
    (foreign_hid,'pet-food','stock','{"id":"pet-food","name":"Foreign pet food","location":"Pantry","unit":"Dosen","closed":48,"opened":0}');
  INSERT INTO public.inventory_consumption_rules(household_id,stock_id,start_date,quantity,interval_count,interval_unit,minimum_stock,stock_unit,enabled,notifications_enabled,processed_occurrences)
    VALUES(foreign_hid,'pet-food','2026-01-01',2,1,'day',12,'Dosen',true,true,0);
END;
$$;
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  hid uuid := current_setting('pet01.hid')::uuid;
  foreign_hid uuid := current_setting('pet01.foreign_hid')::uuid;
  as_of date := (clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  rule jsonb := jsonb_build_object('startDate',(as_of-5)::text,'quantity',2,'interval',1,'intervalUnit','day','minimumStock',12,'enabled',true,'notificationsEnabled',true);
  saved jsonb;
  edited jsonb;
  revision uuid;
  invalid_rule jsonb;
  original_stock jsonb;
BEGIN
  SELECT data INTO STRICT original_stock FROM public.household_items WHERE household_id=hid AND id='pet-food';
  saved := public.save_inventory_consumption_rule(hid,'pet-food',NULL,rule);
  revision := (saved->>'revision')::uuid;
  IF saved->'processed_occurrences' IS DISTINCT FROM '5'::jsonb OR saved->>'stock_unit' <> 'Dosen' THEN
    RAISE EXCEPTION 'Incorrect initial cursor or unit';
  END IF;
  IF (SELECT count(*) FROM public.inventory_consumption_rules WHERE stock_id='pet-food') <> 1 THEN
    RAISE EXCEPTION 'RLS did not isolate household';
  END IF;
  IF public.save_inventory_consumption_rule(hid,'pet-food',revision,rule) IS DISTINCT FROM saved THEN
    RAISE EXCEPTION 'No-op save changed rule';
  END IF;
  edited := public.save_inventory_consumption_rule(hid,'pet-food',revision,rule || '{"minimumStock":10}');
  IF edited->'processed_occurrences' IS DISTINCT FROM saved->'processed_occurrences' OR edited->>'revision' = saved->>'revision' THEN
    RAISE EXCEPTION 'Threshold edit changed schedule or failed to revise';
  END IF;
  BEGIN
    PERFORM public.save_inventory_consumption_rule(hid,'pet-food',revision,rule);
    RAISE EXCEPTION 'Stale save accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.delete_inventory_consumption_rule(hid,'pet-food',revision);
    RAISE EXCEPTION 'Stale deletion accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  revision := (edited->>'revision')::uuid;
  FOR invalid_rule IN SELECT value FROM jsonb_array_elements('[{"quantity":0},{"quantity":1.5},{"interval":0},{"intervalUnit":"year"},{"startDate":"2026-02-30"},{"enabled":"true"},{"minimumStock":-1},{"processedOccurrences":99},{"notificationsEnabled":null}]') LOOP
    BEGIN
      PERFORM public.save_inventory_consumption_rule(hid,'pet-food',revision,rule || invalid_rule);
      RAISE EXCEPTION 'Malformed rule accepted: %', invalid_rule;
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  END LOOP;
  BEGIN
    PERFORM public.save_inventory_consumption_rule(foreign_hid,'pet-food',NULL,rule);
    RAISE EXCEPTION 'Foreign rule edit accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.delete_inventory_consumption_rule(foreign_hid,'pet-food',revision);
    RAISE EXCEPTION 'Foreign deletion accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.save_inventory_consumption_rule(hid,'missing',NULL,rule);
    RAISE EXCEPTION 'Missing stock accepted';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  IF original_stock IS DISTINCT FROM (SELECT data FROM public.household_items WHERE household_id=hid AND id='pet-food') THEN
    RAISE EXCEPTION 'Configuration changed inventory';
  END IF;
  -- Execute the mutation separately so the subsequent query uses a fresh snapshot.
  IF public.delete_inventory_consumption_rule(hid,'pet-food',revision) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Rule deletion did not return success';
  END IF;
  IF EXISTS (SELECT 1 FROM public.inventory_consumption_rules WHERE household_id=hid AND stock_id='pet-food') THEN
    RAISE EXCEPTION 'Rule still exists after deletion';
  END IF;
  IF public.delete_inventory_consumption_rule(hid,'pet-food',revision) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Repeated rule deletion did not return success';
  END IF;
  IF original_stock IS DISTINCT FROM (SELECT data FROM public.household_items WHERE household_id=hid AND id='pet-food') THEN
    RAISE EXCEPTION 'Rule deletion changed inventory';
  END IF;
END;
$$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: PET-01 consumption rule persistence (fixtures rolled back)' AS result;
