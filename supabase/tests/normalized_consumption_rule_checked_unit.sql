-- Fictional records only. Use a disposable database; all fixture writes roll back.
BEGIN;
DO $test$
DECLARE
  actor uuid := gen_random_uuid();
  peer uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  loc text := 'loc-'||gen_random_uuid();
  product text := 'product-'||gen_random_uuid();
  stock_id_value text := 'stock-'||gen_random_uuid();
  today date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  input jsonb := jsonb_build_object('startDate',(today-10)::text,'quantity',1,'interval',1,'intervalUnit','day',
    'minimumStock',7,'enabled',true,'notificationsEnabled',true);
  current_rule jsonb;
  changed_rule jsonb;
BEGIN
  INSERT INTO auth.users(id,aud,role,email)
    VALUES(actor,'authenticated','authenticated',actor||'@example.invalid'),
          (peer,'authenticated','authenticated',peer||'@example.invalid'),
          (outsider,'authenticated','authenticated',outsider||'@example.invalid');
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(hid,'Fictional checked normalized rule',upper(substr(replace(hid::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner'),(hid,peer,'member');
  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,loc,'location',jsonb_build_object('id',loc,'type','cabinet','number',2,'customName',NULL)),
    (hid,product,'product',jsonb_build_object('id',product,'name','Fixture food','ean','','categoryId',NULL,
      'defaultLocationId',loc,'stockUnit','packages','packSize',400,'packUnit','g')),
    (hid,stock_id_value,'stock',jsonb_build_object('id',stock_id_value,'productId',product,
      'locationId',loc,'closed',30,'opened',0,'min',1));
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;

  PERFORM set_config('request.jwt.claim.sub',outsider::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.save_inventory_consumption_rule_checked(hid,stock_id_value,'packages',NULL,input);
    RAISE EXCEPTION 'A nonmember saved the rule';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  BEGIN
    PERFORM public.save_inventory_consumption_rule_checked(hid,stock_id_value,'Packungen',NULL,input);
    RAISE EXCEPTION 'A display label was accepted as an expected unit ID';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  current_rule := public.save_inventory_consumption_rule_checked(hid,stock_id_value,'packages',NULL,input);
  IF current_rule->>'stock_unit' IS DISTINCT FROM 'packages' OR current_rule->'processed_occurrences' IS DISTINCT FROM '10'::jsonb THEN
    RAISE EXCEPTION 'Unexpected canonical unit or initial schedule cursor';
  END IF;

  PERFORM set_config('request.jwt.claim.sub',peer::text,true);
  changed_rule := public.save_inventory_consumption_rule_checked(hid,stock_id_value,'packages',
    (current_rule->>'revision')::uuid,input||'{"minimumStock":8}');
  IF changed_rule->'minimum_stock' IS DISTINCT FROM '8'::jsonb OR changed_rule->'quantity' IS DISTINCT FROM '1'::jsonb
    OR changed_rule->'processed_occurrences' IS DISTINCT FROM current_rule->'processed_occurrences' THEN
    RAISE EXCEPTION 'Threshold change reset the rule or its cursor';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  BEGIN
    PERFORM public.save_inventory_consumption_rule_checked(hid,stock_id_value,'packages',
      (current_rule->>'revision')::uuid,input||'{"quantity":2}');
    RAISE EXCEPTION 'A stale rule revision overwrote the latest rule';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  IF (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id=stock_id_value) IS DISTINCT FROM '30'::jsonb
    OR EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid AND kind='log') THEN
    RAISE EXCEPTION 'Rule creation or threshold change unexpectedly deducted stock';
  END IF;
  RESET ROLE;

  UPDATE public.household_storage_contracts SET writes_paused=true WHERE household_id=hid;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.save_inventory_consumption_rule_checked(hid,stock_id_value,'packages',
      (changed_rule->>'revision')::uuid,input);
    RAISE EXCEPTION 'Rule changed while storage writes were paused';
  EXCEPTION WHEN SQLSTATE 'PT423' THEN NULL; END;
  RESET ROLE;
  RAISE NOTICE 'PASS: v2 consumption rules use canonical units and preserve revisions';
END;
$test$;
ROLLBACK;
