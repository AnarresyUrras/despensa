-- Run only against an empty, isolated test database. Never changes the schedule.
BEGIN;
SET LOCAL lock_timeout='5s';
LOCK TABLE public.households IN SHARE ROW EXCLUSIVE MODE;
DO $test$
DECLARE
  actor uuid := gen_random_uuid();
  hid uuid;
  loc text;
  food text;
  paused_food text;
  episode uuid;
  today date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  input jsonb := jsonb_build_object('startDate',(today-2)::text,'quantity',2,'interval',1,'intervalUnit','day',
    'minimumStock',3,'enabled',true,'notificationsEnabled',true);
  receipt jsonb;
BEGIN
  IF EXISTS (SELECT 1 FROM public.households) OR EXISTS (SELECT 1 FROM public.inventory_consumption_rules) THEN
    RAISE EXCEPTION 'Use an isolated test database with no preexisting households or rules';
  END IF;
  INSERT INTO auth.users(id,aud,role,email)
    VALUES(actor,'authenticated','authenticated',actor||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  hid := public.create_normalized_household('Fictional v2 consumption scheduler');
  SELECT id INTO STRICT loc FROM public.household_items WHERE household_id=hid AND kind='location'
    AND data->>'type'='cabinet' AND data->>'number'='1';

  food := public.create_normalized_manual_stock(hid,gen_random_uuid(),
    jsonb_build_object('name','Scheduled food','ean','','locationId',loc,'stockUnit','cans','packSize',400,
      'packUnit','g','closed',7,'opened',0,'min',1,'freezerLayoutId',NULL,'freezerBoxId',NULL,
      'openedRemaining',NULL,'remainingEstimated',false,'expiry',''))->>'stockId';
  paused_food := public.create_normalized_manual_stock(hid,gen_random_uuid(),
    jsonb_build_object('name','Paused food','ean','','locationId',loc,'stockUnit','cans','packSize',400,
      'packUnit','g','closed',7,'opened',0,'min',1,'freezerLayoutId',NULL,'freezerBoxId',NULL,
      'openedRemaining',NULL,'remainingEstimated',false,'expiry',''))->>'stockId';
  IF food IS NULL OR paused_food IS NULL THEN RAISE EXCEPTION 'Unable to seed normalized stock'; END IF;
  PERFORM public.save_inventory_consumption_rule_checked(hid,food,'cans',NULL,input);
  PERFORM public.save_inventory_consumption_rule_checked(hid,paused_food,'cans',NULL,input||'{"enabled":false}');

  -- Simulate two accrued occurrences by rewinding only the fictional rule cursors.
  -- On creation the real API deliberately sets the cursor to "today".
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  UPDATE public.inventory_consumption_rules SET processed_occurrences=0 WHERE household_id=hid;
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;
  PERFORM set_config('request.jwt.claim.sub','',true);
  PERFORM set_config('request.jwt.claims','{}',true);
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Expected no client session'; END IF;
  receipt := public.run_daily_inventory_consumption();
  IF receipt->>'status' IS DISTINCT FROM 'completed' OR receipt->'processedHouseholds' IS DISTINCT FROM '1'::jsonb
    OR receipt->'processedRules' IS DISTINCT FROM '2'::jsonb THEN
    RAISE EXCEPTION 'Unexpected scheduler receipt: %',receipt;
  END IF;
  IF (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id=food) IS DISTINCT FROM '3'::jsonb
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id=paused_food) IS DISTINCT FROM '7'::jsonb
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log' AND id LIKE 'consumption:%')<>1
    OR EXISTS (SELECT 1 FROM public.inventory_consumption_rules WHERE household_id=hid AND processed_occurrences<>2) THEN
    RAISE EXCEPTION 'Scheduled deduction, paused rule, or occurrence marker was wrong';
  END IF;
  SELECT id INTO STRICT episode FROM public.inventory_restock_episodes WHERE household_id=hid
    AND stock_id=food AND resolved_on IS NULL AND reason='threshold';

  PERFORM public.run_daily_inventory_consumption();
  IF (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log' AND id LIKE 'consumption:%')<>1
    OR (SELECT count(*) FROM public.inventory_restock_episodes WHERE household_id=hid)<>1
    OR NOT EXISTS (SELECT 1 FROM public.inventory_restock_episodes WHERE id=episode AND resolved_on IS NULL)
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id=food) IS DISTINCT FROM '3'::jsonb THEN
    RAISE EXCEPTION 'Repeating the scheduler duplicated a deduction or restock alert';
  END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: v2 daily consumption scheduler (fixtures rolled back)' AS result;
