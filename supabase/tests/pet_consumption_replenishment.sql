-- PET-01: isolated test database only. All fictional fixtures roll back.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  foreign_hid uuid := gen_random_uuid();
  as_of date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  PERFORM set_config('pet01.restock_hid',hid::text,true);
  PERFORM set_config('pet01.restock_foreign',foreign_hid::text,true);
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'Fictional replenishment fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (foreign_hid,'Foreign replenishment fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'food','stock','{"id":"food","name":"Fictional food","location":"Pantry","unit":"Dosen","closed":3,"opened":1,"min":0}'),
    (hid,'pause','stock','{"id":"pause","name":"Fictional pause","location":"Pantry","unit":"Dosen","closed":9,"opened":0}'),
    (hid,'delete','stock','{"id":"delete","name":"Fictional delete","location":"Pantry","unit":"Dosen","closed":9,"opened":0}'),
    (foreign_hid,'food','stock','{"id":"food","name":"Foreign food","location":"Pantry","unit":"Dosen","closed":10,"opened":0}');
  INSERT INTO public.inventory_consumption_rules(household_id,stock_id,start_date,quantity,interval_count,interval_unit,minimum_stock,stock_unit,enabled,notifications_enabled,processed_occurrences) VALUES
    (hid,'food',as_of-5,2,1,'day',2,'Dosen',true,true,0),
    (hid,'pause',as_of-2,2,1,'day',2,'Dosen',true,true,0),
    (hid,'delete',as_of-2,2,1,'day',2,'Dosen',true,true,0),
    (foreign_hid,'food',as_of-5,2,1,'day',2,'Dosen',true,true,0);
END;
$$;
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  hid uuid := current_setting('pet01.restock_hid')::uuid;
  foreign_hid uuid := current_setting('pet01.restock_foreign')::uuid;
  revision uuid;
  op uuid := gen_random_uuid();
  receipt jsonb;
  saved jsonb;
  actual jsonb;
  as_of date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
BEGIN
  IF has_function_privilege('anon','public.reconcile_inventory_consumption(uuid)','EXECUTE')
    OR has_function_privilege('service_role','public.reconcile_inventory_consumption(uuid)','EXECUTE')
    OR NOT has_function_privilege('authenticated','public.reconcile_inventory_consumption(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected reconciliation privileges';
  END IF;
  BEGIN
    PERFORM public.reconcile_inventory_consumption(foreign_hid);
    RAISE EXCEPTION 'Foreign reconciliation accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- A pause or deletion settles the old schedule before changing it.
  SELECT r.revision INTO STRICT revision FROM public.inventory_consumption_rules r WHERE household_id=hid AND stock_id='pause';
  saved := public.save_inventory_consumption_rule(hid,'pause',revision,jsonb_build_object(
    'startDate',as_of-2,'quantity',2,'interval',1,'intervalUnit','day','minimumStock',2,'enabled',false,'notificationsEnabled',true));
  IF saved->'enabled' IS DISTINCT FROM 'false'::jsonb OR
    (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='pause') IS DISTINCT FROM '5'::jsonb THEN
    RAISE EXCEPTION 'Pause did not settle the old schedule';
  END IF;
  SELECT r.revision INTO STRICT revision FROM public.inventory_consumption_rules r WHERE household_id=hid AND stock_id='delete';
  PERFORM public.delete_inventory_consumption_rule(hid,'delete',revision);
  IF EXISTS(SELECT 1 FROM public.inventory_consumption_rules WHERE household_id=hid AND stock_id='delete') OR
    (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='delete') IS DISTINCT FROM '5'::jsonb THEN
    RAISE EXCEPTION 'Deletion did not settle the old schedule';
  END IF;

  -- Existing RPC must not add stock while historical occurrences are pending.
  BEGIN
    PERFORM public.adjust_inventory_quantity(hid,op,'food','closed',12);
    RAISE EXCEPTION 'Replenishment accepted before reconciliation';
  EXCEPTION WHEN serialization_failure THEN
    IF SQLERRM <> 'Pending automatic consumption; reconcile inventory before replenishing' THEN RAISE; END IF;
  END;
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='food';
  IF actual->'closed' IS DISTINCT FROM '3'::jsonb OR actual->'opened' IS DISTINCT FROM '1'::jsonb THEN
    RAISE EXCEPTION 'Rejected replenishment changed inventory';
  END IF;
  receipt := public.reconcile_inventory_consumption(hid);
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(receipt) v WHERE v->>'stockId'='food'
    AND v->'consumed'='4'::jsonb AND v->'processedOccurrences'='5'::jsonb) THEN
    RAISE EXCEPTION 'Catch-up did not settle only existing stock: %',receipt;
  END IF;
  receipt := public.adjust_inventory_quantity(hid,op,'food','closed',12);
  IF receipt#>'{item,closed}' IS DISTINCT FROM '12'::jsonb OR receipt->'replayed' IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'Replenishment retry or receipt incorrect';
  END IF;
  PERFORM public.adjust_inventory_quantity(hid,op,'food','closed',12);
  PERFORM public.reconcile_inventory_consumption(hid);
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='food';
  IF actual->'closed' IS DISTINCT FROM '12'::jsonb OR actual->'opened' IS DISTINCT FROM '0'::jsonb THEN
    RAISE EXCEPTION 'Repeated reconciliation or replenishment consumed new stock';
  END IF;
  -- Changing units disables the schedule immediately; changing back does not revive it.
  PERFORM public.edit_inventory_item(hid,gen_random_uuid(),'{"id":"food","kind":"stock","expected":{"closed":12,"opened":0,"unit":"Dosen"},"changes":{"unit":"Packungen"}}');
  PERFORM public.edit_inventory_item(hid,gen_random_uuid(),'{"id":"food","kind":"stock","expected":{"closed":12,"opened":0,"unit":"Packungen"},"changes":{"unit":"Dosen"}}');
  IF (SELECT enabled FROM public.inventory_consumption_rules WHERE household_id=hid AND stock_id='food') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Unit change failed to pause rule';
  END IF;
END;
$$;
RESET ROLE;
DO $$
BEGIN
  IF (SELECT data->'closed' FROM public.household_items WHERE household_id=current_setting('pet01.restock_foreign')::uuid AND id='food') IS DISTINCT FROM '10'::jsonb THEN
    RAISE EXCEPTION 'Foreign stock changed';
  END IF;
END;
$$;
ROLLBACK;
SELECT 'PASS: PET-01 replenishment protection (fixtures rolled back)' AS result;
