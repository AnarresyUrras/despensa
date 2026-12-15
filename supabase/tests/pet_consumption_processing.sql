-- PET-01: isolated test database only, with a fictional authenticated test user.
-- No fixtures, rules, or inventory movements survive the rollback.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE FUNCTION pg_temp.pet01_reject_consumption_log() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind = 'log' AND NEW.household_id::text = current_setting('pet01.processing_hid',true)
    AND current_setting('pet01.reject_log',true) = 'on' THEN
    RAISE EXCEPTION 'PET01 injected movement failure';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER pet01_reject_consumption_log BEFORE INSERT ON public.household_items
FOR EACH ROW EXECUTE FUNCTION pg_temp.pet01_reject_consumption_log();
DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  foreign_hid uuid := gen_random_uuid();
  receipt jsonb;
  actual jsonb;
  initial_revision uuid;
  log_count bigint;
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_function_privilege(role_name,'public._process_inventory_consumption(uuid,text,date)','EXECUTE') THEN
      RAISE EXCEPTION 'Private processing function exposed to %',role_name;
    END IF;
  END LOOP;
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  PERFORM set_config('pet01.processing_hid',hid::text,true);
  PERFORM set_config('pet01.reject_log','off',true);
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'Fictional consumption fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (foreign_hid,'Foreign consumption fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'food','stock','{"id":"food","name":"Fictional food","location":"Pantry","unit":"Dosen","closed":47,"opened":1,"min":0}'),
    (hid,'paused','stock','{"id":"paused","name":"Fictional paused","location":"Pantry","unit":"Dosen","closed":10,"opened":0}'),
    (hid,'changed-unit','stock','{"id":"changed-unit","name":"Fictional changed unit","location":"Pantry","unit":"Packungen","closed":10,"opened":0}'),
    (hid,'monthly','stock','{"id":"monthly","name":"Fictional filters","location":"Pantry","unit":"Stück","closed":5,"opened":0}'),
    (hid,'failure','stock','{"id":"failure","name":"Fictional failure","location":"Pantry","unit":"Dosen","closed":5,"opened":0}'),
    (foreign_hid,'food','stock','{"id":"food","name":"Foreign food","location":"Pantry","unit":"Dosen","closed":48,"opened":0}');
  INSERT INTO public.inventory_consumption_rules(household_id,stock_id,start_date,quantity,interval_count,interval_unit,minimum_stock,stock_unit,enabled,notifications_enabled,processed_occurrences) VALUES
    (hid,'food','2026-01-01',2,1,'day',12,'Dosen',true,true,0),
    (hid,'paused','2026-01-01',2,1,'day',2,'Dosen',false,true,0),
    (hid,'changed-unit','2026-01-01',2,1,'day',2,'Dosen',true,true,0),
    (hid,'monthly','2024-01-31',1,1,'month',2,'Stück',true,true,0),
    (hid,'failure','2026-01-01',2,1,'day',2,'Dosen',true,true,0),
    (foreign_hid,'food','2026-01-01',2,1,'day',12,'Dosen',true,true,0);

  SELECT revision INTO initial_revision FROM public.inventory_consumption_rules WHERE household_id=hid AND stock_id='food';
  receipt := public._process_inventory_consumption(hid,'food','2026-01-19');
  IF receipt->>'status' <> 'processed' OR receipt->'consumed' IS DISTINCT FROM '36'::jsonb
    OR receipt->'remainingStock' IS DISTINCT FROM '12'::jsonb OR receipt->'needsRestock' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'Catch-up or restock calculation incorrect: %',receipt;
  END IF;
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='food';
  IF actual->'closed' IS DISTINCT FROM '12'::jsonb OR actual->'opened' IS DISTINCT FROM '0'::jsonb THEN
    RAISE EXCEPTION 'Opened-first consumption failed';
  END IF;
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id=receipt#>>'{movement,id}' AND kind='log';
  IF actual->'qty' IS DISTINCT FROM '36'::jsonb OR actual->>'type' <> 'out' OR actual->>'scope' <> 'stock' THEN
    RAISE EXCEPTION 'Incorrect movement';
  END IF;
  receipt := public._process_inventory_consumption(hid,'food','2026-01-19');
  IF receipt->>'status' <> 'not_due' OR receipt->'consumed' IS DISTINCT FROM '0'::jsonb THEN
    RAISE EXCEPTION 'Repeated run deducted stock';
  END IF;
  receipt := public._process_inventory_consumption(hid,'food','2026-01-18');
  IF receipt->'processedOccurrences' IS DISTINCT FROM '18'::jsonb THEN RAISE EXCEPTION 'Cursor rewound'; END IF;
  SELECT count(*) INTO log_count FROM public.household_items WHERE household_id=hid AND kind='log';
  IF log_count <> 1 OR initial_revision IS DISTINCT FROM (SELECT revision FROM public.inventory_consumption_rules WHERE household_id=hid AND stock_id='food') THEN
    RAISE EXCEPTION 'Replay added movements or changed configuration revision';
  END IF;

  receipt := public._process_inventory_consumption(hid,'food','2026-02-01');
  IF receipt->'consumed' IS DISTINCT FROM '12'::jsonb OR receipt->'remainingStock' IS DISTINCT FROM '0'::jsonb
    OR receipt->'processedOccurrences' IS DISTINCT FROM '31'::jsonb THEN RAISE EXCEPTION 'Empty stock created debt'; END IF;
  receipt := public._process_inventory_consumption(hid,'food','2026-02-02');
  IF receipt->'consumed' IS DISTINCT FROM '0'::jsonb OR receipt->'processedOccurrences' IS DISTINCT FROM '32'::jsonb THEN RAISE EXCEPTION 'Empty stock cursor failed'; END IF;
  receipt := public._process_inventory_consumption(hid,'paused','2026-01-06');
  IF receipt->>'status' <> 'paused' OR receipt->'remainingStock' IS DISTINCT FROM '10'::jsonb
    OR receipt->'processedOccurrences' IS DISTINCT FROM '5'::jsonb THEN RAISE EXCEPTION 'Paused rule consumed stock'; END IF;
  receipt := public._process_inventory_consumption(hid,'changed-unit','2026-01-06');
  IF receipt->>'status' <> 'unit_mismatch' OR receipt->'remainingStock' IS DISTINCT FROM '10'::jsonb
    OR receipt->'needsRestock' IS DISTINCT FROM 'false'::jsonb OR EXISTS(SELECT 1 FROM public.inventory_consumption_rules WHERE household_id=hid AND stock_id='changed-unit' AND enabled) THEN
    RAISE EXCEPTION 'Changed unit not blocked';
  END IF;
  receipt := public._process_inventory_consumption(hid,'monthly','2024-02-29');
  IF receipt->'consumed' IS DISTINCT FROM '1'::jsonb THEN RAISE EXCEPTION 'Leap-day occurrence failed'; END IF;
  receipt := public._process_inventory_consumption(hid,'monthly','2024-03-30');
  IF receipt->'consumed' IS DISTINCT FROM '0'::jsonb THEN RAISE EXCEPTION 'Month-end drift'; END IF;
  receipt := public._process_inventory_consumption(hid,'monthly','2024-03-31');
  IF receipt->'consumed' IS DISTINCT FROM '1'::jsonb THEN RAISE EXCEPTION 'Month-end occurrence failed'; END IF;

  -- A failed movement must roll back both the stock update and the cursor.
  PERFORM set_config('pet01.reject_log','on',true);
  BEGIN
    PERFORM public._process_inventory_consumption(hid,'failure','2026-01-02');
    RAISE EXCEPTION 'Expected injected failure';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'PET01 injected movement failure' THEN RAISE; END IF;
  END;
  PERFORM set_config('pet01.reject_log','off',true);
  IF (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='failure') IS DISTINCT FROM '5'::jsonb
    OR (SELECT processed_occurrences FROM public.inventory_consumption_rules WHERE household_id=hid AND stock_id='failure') IS DISTINCT FROM 0::bigint THEN
    RAISE EXCEPTION 'Failed movement changed stock or cursor';
  END IF;
  receipt := public._process_inventory_consumption(hid,'failure','2026-01-02');
  IF receipt->'consumed' IS DISTINCT FROM '2'::jsonb THEN RAISE EXCEPTION 'Retry after rollback failed'; END IF;
  IF (SELECT data->'closed' FROM public.household_items WHERE household_id=foreign_hid AND id='food') IS DISTINCT FROM '48'::jsonb
    OR (SELECT processed_occurrences FROM public.inventory_consumption_rules WHERE household_id=foreign_hid AND stock_id='food') IS DISTINCT FROM 0::bigint THEN
    RAISE EXCEPTION 'Processing touched another household';
  END IF;
  receipt := public._process_inventory_consumption(hid,'absent','2026-01-02');
  IF receipt->>'status' <> 'missing' THEN RAISE EXCEPTION 'Missing stock handling failed'; END IF;
END;
$$;
ROLLBACK;
SELECT 'PASS: PET-01 atomic consumption processing (fixtures rolled back)' AS result;
