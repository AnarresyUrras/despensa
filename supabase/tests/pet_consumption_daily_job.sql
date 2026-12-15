-- Isolated test project with a fictional Auth user and NO preexisting rules.
-- The real scheduler entry point is exercised; all fixtures roll back.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION pg_temp.pet01_daily_reject_log() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind='log' AND NEW.household_id::text=current_setting('pet01.daily_bad',true)
    AND current_setting('pet01.daily_fail',true)='on' THEN
    RAISE EXCEPTION 'Injected scheduled movement failure';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER pet01_daily_reject_log BEFORE INSERT ON public.household_items
FOR EACH ROW EXECUTE FUNCTION pg_temp.pet01_daily_reject_log();
DO $$
DECLARE
  actor uuid;
  good uuid := gen_random_uuid();
  bad uuid := gen_random_uuid();
  orphan uuid := gen_random_uuid();
  as_of date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  receipt jsonb;
  first_episode uuid;
  role_name text;
BEGIN
  IF EXISTS (SELECT 1 FROM public.inventory_consumption_rules) THEN
    RAISE EXCEPTION 'Use an isolated test project with no preexisting consumption rules';
  END IF;
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_function_privilege(role_name,'public.run_daily_inventory_consumption()','EXECUTE')
      OR has_table_privilege(role_name,'public.inventory_consumption_daily_runs','SELECT,INSERT,UPDATE,DELETE') THEN
      RAISE EXCEPTION 'Scheduler or audit access exposed to %',role_name;
    END IF;
  END LOOP;
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub','',true);
  PERFORM set_config('request.jwt.claims','{}',true);
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Expected no client session'; END IF;
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (good,'Fictional scheduled good',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (bad,'Fictional scheduled bad',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (orphan,'Fictional scheduled orphan',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(good,actor,'owner'),(bad,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data)
  SELECT h.id,s.id,'stock',jsonb_build_object('id',s.id,'name','Fictional item','location','Pantry','unit','Dosen','closed',s.qty,'opened',0)
  FROM (VALUES(good),(bad),(orphan)) h(id)
  CROSS JOIN (VALUES('food',5),('paused',10)) s(id,qty);
  INSERT INTO public.inventory_consumption_rules(household_id,stock_id,start_date,quantity,interval_count,interval_unit,minimum_stock,stock_unit,enabled,notifications_enabled,processed_occurrences)
  SELECT h.id,s.id,as_of-3,2,1,'day',2,'Dosen',s.id='food',true,0
  FROM (VALUES(good),(bad),(orphan)) h(id) CROSS JOIN (VALUES('food'),('paused')) s(id);
  PERFORM set_config('pet01.daily_bad',bad::text,true);
  PERFORM set_config('pet01.daily_fail','on',true);
  receipt := public.run_daily_inventory_consumption();
  IF receipt->>'status' IS DISTINCT FROM 'partial' OR receipt->'processedHouseholds' IS DISTINCT FROM '1'::jsonb
    OR receipt->'processedRules' IS DISTINCT FROM '2'::jsonb OR receipt->'failedHouseholds' IS DISTINCT FROM '1'::jsonb
    OR receipt#>'{errorStates,P0001}' IS DISTINCT FROM '1'::jsonb THEN
    RAISE EXCEPTION 'Unexpected partial run: %',receipt;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.inventory_consumption_daily_runs WHERE id=(receipt->>'runId')::uuid
    AND run_on=as_of AND processed_households=1 AND failed_households=1) THEN RAISE EXCEPTION 'Missing run audit'; END IF;
  IF (SELECT data->'closed' FROM public.household_items WHERE household_id=good AND id='food') IS DISTINCT FROM '0'::jsonb
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=good AND id='paused') IS DISTINCT FROM '10'::jsonb
    OR EXISTS (SELECT 1 FROM public.inventory_consumption_rules WHERE household_id=good AND processed_occurrences<>3)
    OR (SELECT count(*) FROM public.household_items WHERE household_id=good AND kind='log')<>1 THEN
    RAISE EXCEPTION 'Catch-up, paused rule or nonnegative stock failed';
  END IF;
  IF EXISTS (SELECT 1 FROM public.inventory_consumption_rules WHERE household_id IN (bad,orphan) AND processed_occurrences<>0)
    OR EXISTS (SELECT 1 FROM public.household_items WHERE household_id IN (bad,orphan) AND kind='log')
    OR EXISTS (SELECT 1 FROM public.inventory_restock_episodes WHERE household_id IN (bad,orphan))
    OR EXISTS (SELECT 1 FROM public.household_items WHERE household_id IN (bad,orphan) AND id='food' AND data->'closed'<>'5'::jsonb) THEN
    RAISE EXCEPTION 'Failed or orphan household was modified';
  END IF;
  SELECT id INTO STRICT first_episode FROM public.inventory_restock_episodes WHERE household_id=good AND stock_id='food' AND resolved_on IS NULL;
  PERFORM set_config('pet01.daily_fail','off',true);
  receipt := public.run_daily_inventory_consumption();
  IF receipt->>'status' IS DISTINCT FROM 'completed' OR receipt->'processedHouseholds' IS DISTINCT FROM '2'::jsonb
    OR receipt->'failedHouseholds' IS DISTINCT FROM '0'::jsonb THEN RAISE EXCEPTION 'Retry did not recover: %',receipt; END IF;
  IF (SELECT count(*) FROM public.household_items WHERE household_id IN (good,bad) AND kind='log')<>2
    OR (SELECT count(*) FROM public.inventory_restock_episodes WHERE household_id=good AND stock_id='food')<>1
    OR NOT EXISTS (SELECT 1 FROM public.inventory_restock_episodes WHERE id=first_episode AND resolved_on IS NULL)
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=bad AND id='food') IS DISTINCT FROM '0'::jsonb THEN
    RAISE EXCEPTION 'Retry duplicated deductions/alerts or missed the failed household';
  END IF;
  PERFORM public.run_daily_inventory_consumption();
  IF (SELECT count(*) FROM public.household_items WHERE household_id IN (good,bad) AND kind='log')<>2 THEN
    RAISE EXCEPTION 'Repeated daily run created a duplicate movement';
  END IF;
END;
$$;
ROLLBACK;
SELECT 'PASS: PET-01 daily consumption job (fixtures rolled back)' AS result;
