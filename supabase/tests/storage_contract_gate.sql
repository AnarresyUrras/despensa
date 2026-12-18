-- BUG-143 (07A): run ONLY on a disposable test project after the gate migration.
-- Requires at least one fictional auth user. All fixture changes roll back.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $setup$
DECLARE
  actor uuid;
  active_hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
  foreign_hid uuid := gen_random_uuid();
  existing_op uuid := gen_random_uuid();
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.households h
    LEFT JOIN public.household_storage_contracts c ON c.household_id = h.id
    WHERE c.household_id IS NULL
  ) THEN RAISE EXCEPTION 'Missing household storage contract'; END IF;

  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.household_storage_contracts'::regclass)
    OR has_table_privilege('authenticated', 'public.household_storage_contracts', 'SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('anon', 'public.household_storage_contracts', 'SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('service_role', 'public.household_storage_contracts', 'SELECT,INSERT,UPDATE,DELETE')
    OR has_function_privilege('anon', 'public.get_household_storage_contract(uuid)', 'EXECUTE')
    OR NOT has_function_privilege('authenticated', 'public.get_household_storage_contract(uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public._assert_legacy_storage_write_allowed(uuid,boolean)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public._guard_legacy_storage_write()', 'EXECUTE')
  THEN RAISE EXCEPTION 'Unexpected storage contract grants'; END IF;

  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  PERFORM set_config('bug143.hid', active_hid::text, true);
  PERFORM set_config('bug143.other_hid', other_hid::text, true);
  PERFORM set_config('bug143.foreign_hid', foreign_hid::text, true);
  PERFORM set_config('bug143.existing_op', existing_op::text, true);
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',actor,'role','authenticated')::text,true);

  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (active_hid,'Fictional BUG143 fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (other_hid,'Other fictional BUG143 fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (foreign_hid,'Foreign fictional BUG143 fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);

  INSERT INTO public.household_members(household_id,user_id,role) VALUES
    (active_hid,actor,'owner'), (other_hid,actor,'owner');
  INSERT INTO public.household_data(household_id,data) VALUES (active_hid,'{}'), (other_hid,'{}');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (active_hid,'fixture-cat','cat','{"id":"fixture-cat","name":"Fixture pantry"}'),
    (active_hid,'fixture-stock','stock','{"id":"fixture-stock","name":"Fictional beans","location":"Fixture pantry","unit":"Dosen","closed":3,"opened":0,"min":0,"packSize":400,"packUnit":"g"}'),
    (other_hid,'other-cat','cat','{"id":"other-cat","name":"Other fixture pantry"}');

  -- Disabled rule keeps the test independent of the current UTC/local date.
  INSERT INTO public.inventory_consumption_rules
    (household_id,stock_id,start_date,quantity,interval_count,interval_unit,minimum_stock,stock_unit,enabled,notifications_enabled,processed_occurrences)
    VALUES (active_hid,'fixture-stock','2026-01-01',1,1,'day',0,'Dosen',false,false,0);
  INSERT INTO public.inventory_restock_episodes(household_id,stock_id,opened_on,last_evaluated_on,reason)
    VALUES (active_hid,'fixture-stock','2026-01-01','2026-01-01','threshold');
END;
$setup$;

SET LOCAL ROLE authenticated;
DO $legacy$
DECLARE
  hid uuid := current_setting('bug143.hid')::uuid;
  foreign_hid uuid := current_setting('bug143.foreign_hid')::uuid;
  op uuid := current_setting('bug143.existing_op')::uuid;
BEGIN
  IF public.get_household_storage_contract(hid) IS DISTINCT FROM '{"version":1,"writesPaused":false}'::jsonb
    THEN RAISE EXCEPTION 'New household is not active legacy v1'; END IF;
  BEGIN
    PERFORM public.get_household_storage_contract(foreign_hid);
    RAISE EXCEPTION 'Foreign contract was visible';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;
  BEGIN
    UPDATE public.household_storage_contracts SET writes_paused = true WHERE household_id = hid;
    RAISE EXCEPTION 'Client changed storage contract';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;

  -- Direct writes and existing RPCs must continue before any pause.
  INSERT INTO public.household_items(household_id,id,kind,data)
    VALUES (hid,'temp-cat','cat','{"id":"temp-cat","name":"Temporary"}');
  UPDATE public.household_items SET data = data || '{"name":"Updated"}'
    WHERE household_id = hid AND id = 'temp-cat';
  DELETE FROM public.household_items WHERE household_id = hid AND id = 'temp-cat';
  UPDATE public.household_data SET data = '{"migrated":true}' WHERE household_id = hid;
  PERFORM public.adjust_inventory_quantity(hid,op,'fixture-stock','closed',1);
END;
$legacy$;
RESET ROLE;

UPDATE public.household_storage_contracts SET writes_paused = true
WHERE household_id = current_setting('bug143.hid')::uuid;

SET LOCAL ROLE authenticated;
DO $paused$
DECLARE
  hid uuid := current_setting('bug143.hid')::uuid;
  other_hid uuid := current_setting('bug143.other_hid')::uuid;
  op uuid := current_setting('bug143.existing_op')::uuid;
  attempted_op uuid := gen_random_uuid();
  statement text;
BEGIN
  PERFORM set_config('bug143.attempted_op', attempted_op::text, true);

  IF public.get_household_storage_contract(hid) IS DISTINCT FROM '{"version":1,"writesPaused":true}'::jsonb
    THEN RAISE EXCEPTION 'Pause not visible'; END IF;

  FOREACH statement IN ARRAY ARRAY[
    format('INSERT INTO public.household_items(household_id,id,kind,data) VALUES (%L,''new-cat'',''cat'',''{"id":"new-cat","name":"New"}'')',hid),
    format('UPDATE public.household_items SET data=data WHERE household_id=%L AND id=''fixture-cat''',hid),
    format('DELETE FROM public.household_items WHERE household_id=%L AND id=''fixture-cat''',hid),
    format('UPDATE public.household_items SET household_id=%L WHERE household_id=%L AND id=''fixture-cat''',other_hid,hid),
    format('UPDATE public.household_items SET household_id=%L WHERE household_id=%L AND id=''other-cat''',hid,other_hid),
    format('UPDATE public.household_data SET data=''{}'' WHERE household_id=%L',hid),
    format('SELECT public.adjust_inventory_quantity(%L,%L,''fixture-stock'',''closed'',1)',hid,attempted_op),
    format('SELECT public.adjust_inventory_quantity(%L,%L,''fixture-stock'',''closed'',1)',hid,op)
  ] LOOP
    BEGIN
      EXECUTE statement;
      RAISE EXCEPTION 'Paused legacy write or replay unexpectedly succeeded';
    EXCEPTION WHEN SQLSTATE 'PT423' THEN NULL; END;
  END LOOP;

  -- The pause is per household, not global.
  UPDATE public.household_items SET data=data || '{"name":"Still writable"}'
    WHERE household_id=other_hid AND id='other-cat';
  IF NOT FOUND THEN RAISE EXCEPTION 'Different household unexpectedly unavailable'; END IF;
END;
$paused$;
RESET ROLE;

DO $dependencies$
DECLARE
  hid uuid := current_setting('bug143.hid')::uuid;
  attempted_op uuid := current_setting('bug143.attempted_op')::uuid;
  op uuid := current_setting('bug143.existing_op')::uuid;
  statement text;
BEGIN
  IF EXISTS (SELECT 1 FROM public.inventory_operations WHERE household_id=hid AND operation_id=attempted_op)
    OR NOT EXISTS (SELECT 1 FROM public.inventory_operations WHERE household_id=hid AND operation_id=op AND result IS NOT NULL)
    OR (SELECT data->>'closed' FROM public.household_items WHERE household_id=hid AND id='fixture-stock') IS DISTINCT FROM '4'
  THEN RAISE EXCEPTION 'Paused attempt changed stock or operation ledger'; END IF;

  -- Even privileged inventory jobs/RPCs cannot bypass the row triggers.
  FOREACH statement IN ARRAY ARRAY[
    format('UPDATE public.inventory_operations SET result=result WHERE household_id=%L AND operation_id=%L',hid,op),
    format('UPDATE public.inventory_consumption_rules SET quantity=quantity WHERE household_id=%L AND stock_id=''fixture-stock''',hid),
    format('UPDATE public.inventory_restock_episodes SET reason=reason WHERE household_id=%L AND stock_id=''fixture-stock''',hid)
  ] LOOP
    BEGIN
      EXECUTE statement;
      RAISE EXCEPTION 'Paused dependency unexpectedly writable';
    EXCEPTION WHEN SQLSTATE 'PT423' THEN NULL; END;
  END LOOP;
END;
$dependencies$;

-- Unpausing v1 allows an exact replay of the original committed receipt,
-- not a second decrement/increment. Only the test administrator may change
-- the gate. There is intentionally no promotion endpoint.
UPDATE public.household_storage_contracts SET writes_paused = false
WHERE household_id = current_setting('bug143.hid')::uuid;
SET LOCAL ROLE authenticated;
DO $resumed$
DECLARE
  hid uuid := current_setting('bug143.hid')::uuid;
  receipt jsonb;
BEGIN
  receipt := public.adjust_inventory_quantity(hid,current_setting('bug143.existing_op')::uuid,'fixture-stock','closed',1);
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb
    OR (SELECT data->>'closed' FROM public.household_items WHERE household_id=hid AND id='fixture-stock') IS DISTINCT FROM '4'
  THEN RAISE EXCEPTION 'Legacy replay changed inventory'; END IF;
END;
$resumed$;
RESET ROLE;

-- Simulate a future incompatible contract in this rolled-back fixture only.
UPDATE public.household_storage_contracts SET version = 2
WHERE household_id = current_setting('bug143.hid')::uuid;
SET LOCAL ROLE authenticated;
DO $upgrade_required$
DECLARE hid uuid := current_setting('bug143.hid')::uuid;
BEGIN
  IF public.get_household_storage_contract(hid) IS DISTINCT FROM '{"version":2,"writesPaused":false}'::jsonb
    THEN RAISE EXCEPTION 'Incompatible version not visible'; END IF;
  BEGIN
    UPDATE public.household_items SET data=data WHERE household_id=hid AND id='fixture-cat';
    RAISE EXCEPTION 'Incompatible legacy mutation accepted';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
  BEGIN
    PERFORM public.adjust_inventory_quantity(hid,gen_random_uuid(),'fixture-stock','closed',1);
    RAISE EXCEPTION 'Incompatible RPC mutation accepted';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
END;
$upgrade_required$;
RESET ROLE;

ROLLBACK;
SELECT 'PASS: BUG-143 storage contract gate (fixtures rolled back)' AS result;
