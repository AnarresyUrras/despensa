-- PET-01: isolated test database only. All fictional fixtures roll back.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
  as_of date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  receipt jsonb;
  first_episode uuid;
  second_episode uuid;
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_function_privilege(role_name,'public._evaluate_inventory_restock(uuid,text,date)','EXECUTE')
       OR has_function_privilege(role_name,'public._process_inventory_consumption_and_restock(uuid,text,date)','EXECUTE')
       OR has_table_privilege(role_name,'public.inventory_restock_episodes','INSERT,UPDATE,DELETE') THEN
      RAISE EXCEPTION 'Restock mutation exposed to %',role_name;
    END IF;
  END LOOP;
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'Fictional restock fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (other_hid,'Foreign restock fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'food','stock','{"id":"food","name":"Fictional food","location":"Pantry","unit":"Dosen","closed":15,"opened":0}'),
    (hid,'monthly','stock','{"id":"monthly","name":"Fictional filters","location":"Pantry","unit":"Stück","closed":1,"opened":0}'),
    (hid,'disabled','stock','{"id":"disabled","name":"Fictional disabled","location":"Pantry","unit":"Dosen","closed":0,"opened":0}'),
    (other_hid,'food','stock','{"id":"food","name":"Foreign food","location":"Pantry","unit":"Dosen","closed":0,"opened":0}');
  INSERT INTO public.inventory_consumption_rules(household_id,stock_id,start_date,quantity,interval_count,interval_unit,minimum_stock,stock_unit,enabled,notifications_enabled,processed_occurrences) VALUES
    (hid,'food',as_of,2,1,'day',12,'Dosen',true,true,0),
    (hid,'monthly','2024-01-31',1,1,'month',0,'Stück',true,true,0),
    (hid,'disabled',as_of,2,1,'day',12,'Dosen',true,false,0),
    (other_hid,'food',as_of,2,1,'day',12,'Dosen',true,true,0);

  receipt := public._evaluate_inventory_restock(hid,'food',as_of);
  IF receipt->>'status' <> 'clear' THEN RAISE EXCEPTION 'Eight days of stock must not alert: %',receipt; END IF;
  UPDATE public.household_items SET data=jsonb_set(data,'{closed}','14') WHERE household_id=hid AND id='food';
  receipt := public._evaluate_inventory_restock(hid,'food',as_of);
  first_episode := (receipt->>'episodeId')::uuid;
  IF receipt->>'reason' <> 'soon' OR receipt->'created' IS DISTINCT FROM 'true'::jsonb OR first_episode IS NULL THEN
    RAISE EXCEPTION 'Seven-day early warning missing: %',receipt;
  END IF;
  receipt := public._evaluate_inventory_restock(hid,'food',as_of);
  IF (receipt->>'episodeId')::uuid IS DISTINCT FROM first_episode OR receipt->'created' IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'Repeated evaluation created a duplicate';
  END IF;
  UPDATE public.household_items SET data=jsonb_set(data,'{closed}','12') WHERE household_id=hid AND id='food';
  receipt := public._evaluate_inventory_restock(hid,'food',as_of);
  IF receipt->>'reason' <> 'threshold' OR (receipt->>'episodeId')::uuid IS DISTINCT FROM first_episode THEN
    RAISE EXCEPTION 'Threshold equality or escalation failed';
  END IF;
  UPDATE public.household_items SET data=jsonb_set(data,'{closed}','13') WHERE household_id=hid AND id='food';
  IF NOT EXISTS (SELECT 1 FROM public.inventory_restock_episodes WHERE id=first_episode AND resolved_on IS NULL) THEN
    RAISE EXCEPTION 'Small refill incorrectly rearmed warning';
  END IF;
  UPDATE public.household_items SET data=jsonb_set(data,'{closed}','40') WHERE household_id=hid AND id='food';
  IF NOT EXISTS (SELECT 1 FROM public.inventory_restock_episodes WHERE id=first_episode AND resolved_on=as_of) THEN
    RAISE EXCEPTION 'Adequate refill did not resolve episode immediately';
  END IF;
  UPDATE public.household_items SET data=jsonb_set(data,'{closed}','12') WHERE household_id=hid AND id='food';
  receipt := public._evaluate_inventory_restock(hid,'food',as_of);
  second_episode := (receipt->>'episodeId')::uuid;
  IF second_episode IS NULL OR second_episode=first_episode OR receipt->'created' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'New shortage did not open a new episode';
  END IF;
  UPDATE public.inventory_consumption_rules SET enabled=false WHERE household_id=hid AND stock_id='food';
  IF EXISTS (SELECT 1 FROM public.inventory_restock_episodes WHERE id=second_episode AND resolved_on IS NULL) THEN
    RAISE EXCEPTION 'Pause did not resolve episode';
  END IF;
  receipt := public._evaluate_inventory_restock(hid,'disabled',as_of);
  IF receipt->>'status' <> 'clear' THEN RAISE EXCEPTION 'Opt-out generated warning'; END IF;
  receipt := public._evaluate_inventory_restock(hid,'monthly','2024-02-22');
  IF receipt->>'reason' <> 'soon' THEN RAISE EXCEPTION 'Calendar month-end warning failed: %',receipt; END IF;
  receipt := public._evaluate_inventory_restock(hid,'monthly','2024-02-29');
  IF receipt->>'status' <> 'pending' THEN RAISE EXCEPTION 'Unprocessed consumption evaluated'; END IF;
  receipt := public._process_inventory_consumption_and_restock(hid,'monthly','2024-02-29');
  IF receipt->'remainingStock' IS DISTINCT FROM '0'::jsonb OR NOT EXISTS (
    SELECT 1 FROM public.inventory_restock_episodes WHERE household_id=hid AND stock_id='monthly' AND reason='threshold' AND resolved_on IS NULL
  ) THEN RAISE EXCEPTION 'Consumption and restock integration failed'; END IF;
  IF EXISTS (SELECT 1 FROM public.inventory_restock_episodes WHERE household_id=other_hid) THEN
    RAISE EXCEPTION 'Another household was evaluated';
  END IF;
  PERFORM public._evaluate_inventory_restock(other_hid,'food',as_of);
  -- RLS must hide the other household even when its stock IDs match.
  PERFORM set_config('pet01.restock_own',hid::text,true);
  PERFORM set_config('pet01.restock_other',other_hid::text,true);
END;
$$;
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.inventory_restock_episodes WHERE household_id=current_setting('pet01.restock_own')::uuid)
    OR EXISTS (SELECT 1 FROM public.inventory_restock_episodes WHERE household_id=current_setting('pet01.restock_other')::uuid) THEN
    RAISE EXCEPTION 'Restock episode RLS isolation failed';
  END IF;
END;
$$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: PET-01 restock episodes (fixtures rolled back)' AS result;
