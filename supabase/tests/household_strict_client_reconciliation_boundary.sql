-- Only empty disposable stacks; fictional records roll back.
BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); other_owner uuid:=gen_random_uuid(); other_invite text; h uuid; other uuid; mid uuid; omid uuid;
  loc text; sid text; other_sid text; result jsonb;
  today date:=(statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) OR EXISTS(SELECT 1 FROM auth.users)
    OR EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes) OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes)
    OR EXISTS(SELECT 1 FROM public.inventory_consumption_daily_runs) THEN RAISE EXCEPTION 'Empty disposable stack required'; END IF;
  INSERT INTO auth.users(id,aud,role,email) VALUES(actor,'authenticated','authenticated',actor||'@example.invalid'),(other_owner,'authenticated','authenticated',other_owner||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  SET LOCAL ROLE authenticated;
  h:=public.create_normalized_household('Fictional strict reconciliation');
  PERFORM set_config('request.jwt.claim.sub',other_owner::text,true);
  other:=public.create_normalized_household('Fictional unmarked reconciliation');
  other_invite:=public.get_household_invitation(other)->>'code';
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM public.join_household(other_invite);
  SELECT id INTO STRICT loc FROM public.household_items WHERE household_id=h AND kind='location' AND data->>'type'='cabinet' AND data->>'number'='1';
  sid:=public.create_normalized_manual_stock(h,gen_random_uuid(),jsonb_build_object('name','Fictional scheduled beans','ean','','locationId',loc,
    'freezerLayoutId',NULL,'freezerBoxId',NULL,'stockUnit','cans','packSize',400,'packUnit','g','closed',7,'opened',0,
    'openedRemaining',NULL,'remainingEstimated',false,'min',1,'expiry',''))->>'stockId';
  SELECT id INTO STRICT loc FROM public.household_items WHERE household_id=other AND kind='location' AND data->>'type'='cabinet' AND data->>'number'='1';
  other_sid:=public.create_normalized_manual_stock(other,gen_random_uuid(),jsonb_build_object('name','Fictional scheduled peas','ean','','locationId',loc,
    'freezerLayoutId',NULL,'freezerBoxId',NULL,'stockUnit','cans','packSize',400,'packUnit','g','closed',7,'opened',0,
    'openedRemaining',NULL,'remainingEstimated',false,'min',1,'expiry',''))->>'stockId';
  RESET ROLE;
  SELECT membership_id INTO STRICT mid FROM public.household_members WHERE household_id=h AND user_id=actor;
  SELECT membership_id INTO STRICT omid FROM public.household_members WHERE household_id=other AND user_id=actor;
  -- Synthetic due cursors, without calling the separate rule editor.
  INSERT INTO public.household_storage_v2_transactions VALUES(h,pg_current_xact_id()),(other,pg_current_xact_id());
  INSERT INTO public.inventory_consumption_rules(household_id,stock_id,start_date,quantity,interval_count,interval_unit,minimum_stock,stock_unit,enabled,notifications_enabled,processed_occurrences)
    VALUES(h,sid,today-2,2,1,'day',3,'cans',true,true,0),(other,other_sid,today-2,2,1,'day',3,'cans',true,true,0);
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id IN(h,other);
  INSERT INTO squiroo_mutation.strict_stock_homes VALUES(h);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.reconcile_inventory_consumption(h); RAISE EXCEPTION 'Direct client reconciliation accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.reconcile_membership_inventory_consumption(h,omid); RAISE EXCEPTION 'Wrong member accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM squiroo_mutation.reconcile_consumption_internal(h,true); RAISE EXCEPTION 'Private core exposed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.run_daily_inventory_consumption(); RAISE EXCEPTION 'Worker exposed to client'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public._process_inventory_consumption_and_restock(h,sid,today); RAISE EXCEPTION 'Processor exposed to client'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF (SELECT data->'closed' FROM public.household_items WHERE household_id=h AND id=sid) IS DISTINCT FROM '7'::jsonb THEN RAISE EXCEPTION 'Denied reconciliation changed stock'; END IF;
  result:=public.reconcile_membership_inventory_consumption(h,mid);
  IF jsonb_array_length(result)<>1 OR result#>>'{0,stockId}' IS DISTINCT FROM sid OR result#>'{0,consumed}' IS DISTINCT FROM '4'::jsonb THEN RAISE EXCEPTION 'Unexpected reconciliation result'; END IF;
  IF public.reconcile_membership_inventory_consumption(h,mid)#>'{0,consumed}' IS DISTINCT FROM '0'::jsonb
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=h AND id=sid) IS DISTINCT FROM '3'::jsonb THEN RAISE EXCEPTION 'Repeated reconciliation deducted twice'; END IF;
  IF public.reconcile_inventory_consumption(other)#>'{0,consumed}' IS DISTINCT FROM '4'::jsonb THEN RAISE EXCEPTION 'Unmarked direct reconciliation failed'; END IF;
  RESET ROLE;
  -- Rewind only this fictional strict home's scheduled cursor by one occurrence;
  -- unchanged cron owner path must still consume without any client identity.
  INSERT INTO public.household_storage_v2_transactions VALUES(h,pg_current_xact_id());
  UPDATE public.inventory_consumption_rules SET processed_occurrences=1 WHERE household_id=h AND stock_id=sid;
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=h;
  PERFORM set_config('request.jwt.claim.sub','',true);
  PERFORM set_config('request.jwt.claims','{}',true);
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Expected no client session'; END IF;
  result:=public.run_daily_inventory_consumption();
  IF result->>'status' IS DISTINCT FROM 'completed' OR result->'processedHouseholds' IS DISTINCT FROM '2'::jsonb
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=h AND id=sid) IS DISTINCT FROM '1'::jsonb
    OR (SELECT count(*) FROM public.household_items WHERE household_id=h AND kind='log' AND id LIKE 'consumption:%')<>2
    OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes) THEN RAISE EXCEPTION 'Server worker or scope changed'; END IF;
END $test$;
ROLLBACK;
SELECT 'PASS: strict client reconciliation scope, deduction, repeat, unmarked compatibility, unchanged owner worker' AS result;
