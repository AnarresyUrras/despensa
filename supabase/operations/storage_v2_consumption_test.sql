BEGIN;
-- Disposable Test database only.
ALTER TABLE public.household_items DISABLE TRIGGER domain01_guard_write;
DO $test$
DECLARE h uuid; actor uuid; p text:='product-'||gen_random_uuid(); l text:='loc-'||gen_random_uuid(); sid text:='stock-'||gen_random_uuid(); today date:=(statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date; saved jsonb; actual jsonb; replay jsonb; shopping_op uuid:=gen_random_uuid(); shopping_result jsonb; shopping_replay jsonb;
BEGIN
 SELECT c.household_id,m.user_id INTO STRICT h,actor FROM public.household_storage_contracts c JOIN public.household_members m USING(household_id) WHERE c.version=1 AND NOT c.writes_paused LIMIT 1;
 UPDATE public.household_storage_contracts SET version=2 WHERE household_id=h;
 INSERT INTO public.household_storage_v2_transactions VALUES(h,pg_current_xact_id());
 INSERT INTO public.household_items(household_id,id,kind,data) VALUES
 (h,l,'location',jsonb_build_object('id',l,'type','custom','customName','Test')),
 (h,p,'product',jsonb_build_object('id',p,'name','Test food','ean','','categoryId',NULL,'defaultLocationId',l,'stockUnit','cans','packSize',400,'packUnit','g')),
 (h,sid,'stock',jsonb_build_object('id',sid,'productId',p,'locationId',l,'closed',6,'opened',0,'openedRemaining',NULL,'min',0));
 SET CONSTRAINTS ALL IMMEDIATE;
 DELETE FROM public.household_storage_v2_transactions WHERE household_id=h;
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 saved:=public.save_inventory_consumption_rule(h,sid,NULL,jsonb_build_object('startDate',today::text,'quantity',2,'interval',1,'intervalUnit','day','minimumStock',5,'enabled',true,'notificationsEnabled',true));
 IF saved->>'stock_unit' IS DISTINCT FROM 'cans' THEN RAISE EXCEPTION 'Incorrect rule unit'; END IF;
 actual:=public._process_inventory_consumption_and_restock(h,sid,today+1);
 replay:=public._process_inventory_consumption_and_restock(h,sid,today+1);
 IF actual->'consumed' IS DISTINCT FROM '2'::jsonb OR replay->'consumed' IS DISTINCT FROM '0'::jsonb THEN RAISE EXCEPTION 'Incorrect consumption or replay: %, %',actual,replay; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=h AND id=sid AND data->'closed'='4'::jsonb AND NOT(data ? 'unit' OR data ? 'name' OR data ? 'location')) THEN RAISE EXCEPTION 'Incorrect normalized stock'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.inventory_restock_episodes WHERE household_id=h AND stock_id=sid AND resolved_on IS NULL) THEN RAISE EXCEPTION 'Missing restock episode'; END IF;
 IF EXISTS(SELECT 1 FROM public.household_storage_v2_transactions WHERE household_id=h) THEN RAISE EXCEPTION 'Leaked authorization'; END IF;
 -- Use the actual evaluation date for the public shopping action.
 INSERT INTO public.household_storage_v2_transactions VALUES(h,pg_current_xact_id());
 UPDATE public.inventory_consumption_rules SET start_date=today-1 WHERE household_id=h AND stock_id=sid;
 DELETE FROM public.household_storage_v2_transactions WHERE household_id=h;
 shopping_result:=public.add_restock_shopping_item(h,shopping_op,jsonb_build_object('stockId',sid,'revision',saved->>'revision'));
 shopping_replay:=public.add_restock_shopping_item(h,shopping_op,jsonb_build_object('stockId',sid,'revision',saved->>'revision'));
 IF shopping_replay->'replayed' IS DISTINCT FROM 'true'::jsonb OR shopping_result->>'status' NOT IN ('added','existing','restored') THEN RAISE EXCEPTION 'Invalid shopping result or replay'; END IF;
 IF (SELECT count(*) FROM public.household_items WHERE household_id=h AND kind='shopping' AND data->>'stockId'=sid)>1 THEN RAISE EXCEPTION 'Duplicate shopping item'; END IF;
 -- Restore the original schedule for the threshold edit fixture.
 INSERT INTO public.household_storage_v2_transactions VALUES(h,pg_current_xact_id());
 UPDATE public.inventory_consumption_rules SET start_date=today WHERE household_id=h AND stock_id=sid;
 DELETE FROM public.household_storage_v2_transactions WHERE household_id=h;
 -- Rule edits must preserve the processed cursor when only the threshold changes.
 saved:=public.save_inventory_consumption_rule(h,sid,(saved->>'revision')::uuid,jsonb_build_object('startDate',today::text,'quantity',2,'interval',1,'intervalUnit','day','minimumStock',6,'enabled',true,'notificationsEnabled',true));
 IF saved->'processed_occurrences' IS DISTINCT FROM actual->'processedOccurrences' THEN RAISE EXCEPTION 'Threshold edit reset cursor'; END IF;
 IF NOT public.delete_inventory_consumption_rule(h,sid,(saved->>'revision')::uuid) THEN RAISE EXCEPTION 'Rule deletion failed'; END IF;
 IF EXISTS(SELECT 1 FROM public.inventory_consumption_rules WHERE household_id=h AND stock_id=sid) THEN RAISE EXCEPTION 'Rule persisted after deletion'; END IF;
 IF EXISTS(SELECT 1 FROM public.household_storage_v2_transactions WHERE household_id=h) THEN RAISE EXCEPTION 'Leaked rule authorization'; END IF;
END $test$;
ROLLBACK;
SELECT 'PASS: normalized consumption and replay' AS result;
