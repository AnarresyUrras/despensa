-- Only empty disposable stacks; fictional records roll back.
BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); other_owner uuid:=gen_random_uuid(); other_invite text; h uuid; other uuid; mid uuid; omid uuid;
  loc text; sid text; other_sid text; current_rule jsonb; changed_rule jsonb; rule jsonb; rev uuid; legacy_home uuid;
  legacy_owner uuid:=gen_random_uuid();
  today date:=(statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) OR EXISTS(SELECT 1 FROM auth.users)
    OR EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes) OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes)
    OR EXISTS(SELECT 1 FROM public.inventory_consumption_daily_runs) THEN RAISE EXCEPTION 'Empty disposable stack required'; END IF;
  INSERT INTO auth.users(id,aud,role,email) VALUES(actor,'authenticated','authenticated',actor||'@example.invalid'),(other_owner,'authenticated','authenticated',other_owner||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  SET LOCAL ROLE authenticated;
  h:=public.create_normalized_household('Fictional strict rule editor');
  PERFORM set_config('request.jwt.claim.sub',other_owner::text,true);
  other:=public.create_normalized_household('Fictional unmarked rule editor');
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
  INSERT INTO squiroo_mutation.strict_stock_homes VALUES(h);
  rule:=jsonb_build_object('startDate',(today-2)::text,'quantity',2,'interval',1,'intervalUnit','day','minimumStock',3,'enabled',true,'notificationsEnabled',false);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.save_inventory_consumption_rule(h,sid,NULL,rule); RAISE EXCEPTION 'Unchecked direct rule accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.save_inventory_consumption_rule_checked(h,sid,'cans',NULL,rule); RAISE EXCEPTION 'Checked direct rule accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.delete_inventory_consumption_rule(h,sid,gen_random_uuid()); RAISE EXCEPTION 'Direct missing-rule delete accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM squiroo_mutation.save_consumption_rule_internal(h,sid,NULL,rule,true); RAISE EXCEPTION 'Private unchecked core exposed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM squiroo_mutation.save_consumption_rule_checked_internal(h,sid,'cans',NULL,rule,true); RAISE EXCEPTION 'Private checked core exposed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM squiroo_mutation.delete_consumption_rule_internal(h,sid,gen_random_uuid(),true); RAISE EXCEPTION 'Private delete core exposed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.membership_save_inventory_consumption_rule_checked(h,omid,sid,'cans',NULL,rule); RAISE EXCEPTION 'Wrong member accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.membership_save_inventory_consumption_rule_checked(h,mid,sid,'packages',NULL,rule); RAISE EXCEPTION 'Incorrect unit accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  IF EXISTS(SELECT 1 FROM public.inventory_consumption_rules WHERE household_id=h) THEN RAISE EXCEPTION 'Denied requests wrote a rule'; END IF;
  current_rule:=public.membership_save_inventory_consumption_rule_checked(h,mid,sid,'cans',NULL,rule);
  rev:=(current_rule->>'revision')::uuid;
  IF current_rule->'processed_occurrences' IS DISTINCT FROM '2'::jsonb OR current_rule->>'stock_unit' IS DISTINCT FROM 'cans' THEN RAISE EXCEPTION 'Invalid rule baseline'; END IF;
  BEGIN PERFORM public.delete_inventory_consumption_rule(h,sid,rev); RAISE EXCEPTION 'Direct existing-rule delete accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.save_inventory_consumption_rule(h,sid,rev,rule); RAISE EXCEPTION 'Direct existing-rule save accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  -- Make one occurrence due on this fictional stock. Invalid requests must not settle it.
  INSERT INTO public.household_storage_v2_transactions VALUES(h,pg_current_xact_id());
  UPDATE public.inventory_consumption_rules SET processed_occurrences=1 WHERE household_id=h AND stock_id=sid;
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=h;
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.membership_save_inventory_consumption_rule_checked(h,mid,sid,'cans',gen_random_uuid(),rule); RAISE EXCEPTION 'Stale save accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM public.membership_delete_inventory_consumption_rule(h,mid,sid,gen_random_uuid()); RAISE EXCEPTION 'Stale delete accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM public.membership_save_inventory_consumption_rule_checked(h,mid,sid,'cans',rev,rule||'{"quantity":0}'); RAISE EXCEPTION 'Invalid quantity accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  IF (SELECT data->'closed' FROM public.household_items WHERE household_id=h AND id=sid) IS DISTINCT FROM '7'::jsonb THEN RAISE EXCEPTION 'Denied requests settled due stock'; END IF;
  changed_rule:=public.membership_save_inventory_consumption_rule_checked(h,mid,sid,'cans',rev,rule||'{"minimumStock":4}');
  IF changed_rule->'processed_occurrences' IS DISTINCT FROM '2'::jsonb OR changed_rule->'minimum_stock' IS DISTINCT FROM '4'::jsonb OR changed_rule->>'revision'=rev::text
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=h AND id=sid) IS DISTINCT FROM '5'::jsonb THEN RAISE EXCEPTION 'Scoped save did not settle once and preserve baseline'; END IF;
  rev:=(changed_rule->>'revision')::uuid;
  IF public.membership_save_inventory_consumption_rule_checked(h,mid,sid,'cans',rev,rule||'{"minimumStock":4}') IS DISTINCT FROM changed_rule THEN RAISE EXCEPTION 'Identical save changed revision or cursor'; END IF;
  RESET ROLE;
  INSERT INTO public.household_storage_v2_transactions VALUES(h,pg_current_xact_id());
  UPDATE public.inventory_consumption_rules SET processed_occurrences=1 WHERE household_id=h AND stock_id=sid;
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=h;
  SET LOCAL ROLE authenticated;
  IF NOT public.membership_delete_inventory_consumption_rule(h,mid,sid,rev) OR NOT public.membership_delete_inventory_consumption_rule(h,mid,sid,rev) THEN RAISE EXCEPTION 'Scoped delete/replay failed'; END IF;
  BEGIN PERFORM public.delete_inventory_consumption_rule(h,sid,rev); RAISE EXCEPTION 'Direct idempotent delete accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF EXISTS(SELECT 1 FROM public.inventory_consumption_rules WHERE household_id=h)
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=h AND id=sid) IS DISTINCT FROM '3'::jsonb THEN RAISE EXCEPTION 'Scoped deletion did not settle once'; END IF;
  current_rule:=public.save_inventory_consumption_rule(other,other_sid,NULL,rule);
  changed_rule:=public.save_inventory_consumption_rule_checked(other,other_sid,'cans',(current_rule->>'revision')::uuid,rule||'{"minimumStock":4}');
  IF NOT public.delete_inventory_consumption_rule(other,other_sid,(changed_rule->>'revision')::uuid) THEN RAISE EXCEPTION 'Unmarked V2 compatibility failed'; END IF;
  RESET ROLE;
  -- The legacy product editor still calls the same checked/save/delete hooks for V1.
  INSERT INTO auth.users(id,aud,role,email) VALUES(legacy_owner,'authenticated','authenticated',legacy_owner||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',legacy_owner::text,true);
  SET LOCAL ROLE authenticated;
  legacy_home:=public.create_household('Fictional legacy rule editor');
  PERFORM public.create_stock(legacy_home,gen_random_uuid(),jsonb_build_object('stock',
    '{"id":"fictional-rule-food","name":"Fictional food","location":"Haustiere","unit":"Dosen","closed":10,"opened":0,"min":0}'::jsonb,
    'consumptionRuleChange',jsonb_build_object('expectedRevision',NULL,'expectedUnit','Dosen','rule',rule)));
  SELECT revision INTO STRICT rev FROM public.inventory_consumption_rules WHERE household_id=legacy_home AND stock_id='fictional-rule-food';
  PERFORM public.edit_inventory_item(legacy_home,gen_random_uuid(),'{"kind":"stock","id":"fictional-rule-food","expected":{"closed":10,"opened":0,"name":"Fictional food"},"changes":{"name":"Renamed fictional food"}}'::jsonb||jsonb_build_object('consumptionRuleChange',jsonb_build_object('expectedRevision',rev,'expectedUnit','Dosen','rule',NULL)));
  IF EXISTS(SELECT 1 FROM public.inventory_consumption_rules WHERE household_id=legacy_home) THEN RAISE EXCEPTION 'Legacy combined editor did not delete rule'; END IF;
  RESET ROLE;
  IF EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes) OR EXISTS(SELECT 1 FROM public.household_storage_v2_transactions) THEN RAISE EXCEPTION 'Scope marker survived'; END IF;
END $test$;
ROLLBACK;
SELECT 'PASS: strict checked/unchecked consumption rule scope, CAS, due settlement, idempotent delete, V1/V2 compatibility' AS result;
