-- Run only against the dedicated test database. All fixtures roll back.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  foreign_hid uuid := gen_random_uuid();
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM set_config('pet.product.hid',hid::text,true);
  PERFORM set_config('pet.product.foreign',foreign_hid::text,true);
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'Fictional product form',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (foreign_hid,'Foreign product form',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'pending','stock','{"id":"pending","name":"Pending food","location":"Haustiere","unit":"Dosen","closed":10,"opened":0}');
  INSERT INTO public.inventory_consumption_rules(household_id,stock_id,start_date,quantity,interval_count,interval_unit,
    minimum_stock,stock_unit,enabled,notifications_enabled,processed_occurrences) VALUES
    (hid,'pending',(statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date-2,2,1,'day',2,'Dosen',true,true,0);
END;
$$;
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  hid uuid := current_setting('pet.product.hid')::uuid;
  foreign_hid uuid := current_setting('pet.product.foreign')::uuid;
  operation_id uuid := gen_random_uuid();
  failed_id uuid := gen_random_uuid();
  as_of date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  rule jsonb := jsonb_build_object('startDate',as_of,'quantity',2,'interval',1,'intervalUnit','day','minimumStock',2,'enabled',true,'notificationsEnabled',true);
  item jsonb := '{"id":"food","name":"Fictional food","location":"Haustiere","unit":"Dosen","closed":10,"opened":0,"min":0}';
  request jsonb;
  receipt jsonb;
  revision uuid;
  original_revision uuid;
  original_stock jsonb;
BEGIN
  IF has_function_privilege('authenticated','public._prepare_product_consumption_change(uuid,text,jsonb)','EXECUTE')
    OR has_function_privilege('authenticated','public._finish_product_consumption_change(uuid,text,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Internal hooks are exposed';
  END IF;
  -- The old form/API remains compatible and does not create an implicit rule.
  PERFORM public.create_stock(hid,gen_random_uuid(),jsonb_build_object('stock',item || '{"id":"plain"}'));
  IF EXISTS(SELECT 1 FROM public.inventory_consumption_rules WHERE household_id=hid AND stock_id='plain') THEN
    RAISE EXCEPTION 'Plain product acquired an unexpected rule';
  END IF;

  request := jsonb_build_object('stock',item,'consumptionRuleChange',
    jsonb_build_object('expectedRevision',NULL,'expectedUnit','Dosen','rule',rule));
  receipt := public.create_stock(hid,operation_id,request);
  SELECT r.revision INTO STRICT original_revision FROM public.inventory_consumption_rules r WHERE household_id=hid AND stock_id='food';
  IF receipt->>'action' <> 'create_stock' OR receipt->'replayed' IS DISTINCT FROM 'false'::jsonb
    OR receipt->'consumptionRuleApplied' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'Unexpected create receipt';
  END IF;
  receipt := public.create_stock(hid,operation_id,request);
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb OR receipt->'consumptionRuleApplied' IS DISTINCT FROM 'true'::jsonb OR
    (SELECT r.revision FROM public.inventory_consumption_rules r WHERE household_id=hid AND stock_id='food') IS DISTINCT FROM original_revision THEN
    RAISE EXCEPTION 'Replay changed the rule';
  END IF;
  BEGIN
    PERFORM public.create_stock(hid,operation_id,jsonb_set(request,'{consumptionRuleChange,rule,quantity}','3'));
    RAISE EXCEPTION 'Operation ID accepted different rule input';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- A rule rejected after the stock insert must roll back the stock and log.
  BEGIN
    PERFORM public.create_stock(hid,failed_id,jsonb_set(jsonb_set(request,'{stock,id}','"invalid-food"'),'{consumptionRuleChange,rule,quantity}','0'));
    RAISE EXCEPTION 'Invalid rule accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id IN ('invalid-food','workflow:'||failed_id::text||':1')) THEN
    RAISE EXCEPTION 'Failed product-rule write left stock or movement';
  END IF;
  -- Same operation ID can be used after a rolled-back request, with valid input.
  PERFORM public.create_stock(hid,failed_id,jsonb_set(request,'{stock,id}','"valid-food"'));
  IF NOT EXISTS(SELECT 1 FROM public.inventory_consumption_rules WHERE household_id=hid AND stock_id='valid-food') THEN
    RAISE EXCEPTION 'Corrected request did not create its rule';
  END IF;

  -- Add a rule to an existing product with the edit form.
  request := '{"kind":"stock","id":"plain","expected":{"closed":10,"opened":0,"name":"Fictional food"},"changes":{"name":"Renamed food"}}';
  PERFORM public.edit_inventory_item(hid,gen_random_uuid(),request || jsonb_build_object('consumptionRuleChange',
    jsonb_build_object('expectedRevision',NULL,'expectedUnit','Dosen','rule',rule)));
  IF NOT EXISTS(SELECT 1 FROM public.inventory_consumption_rules WHERE household_id=hid AND stock_id='plain') OR
    (SELECT data->>'name' FROM public.household_items WHERE household_id=hid AND id='plain') IS DISTINCT FROM 'Renamed food' THEN
    RAISE EXCEPTION 'Combined edit failed';
  END IF;

  SELECT data INTO STRICT original_stock FROM public.household_items WHERE household_id=hid AND id='food';
  request := '{"kind":"stock","id":"food","expected":{"closed":10,"opened":0,"name":"Fictional food"},"changes":{"name":"Changed food"}}';
  BEGIN
    PERFORM public.edit_inventory_item(hid,gen_random_uuid(),request || jsonb_build_object('consumptionRuleChange',
      jsonb_build_object('expectedRevision',gen_random_uuid(),'expectedUnit','Dosen','rule',rule)));
    RAISE EXCEPTION 'Stale rule revision accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.edit_inventory_item(hid,gen_random_uuid(),request || jsonb_build_object('consumptionRuleChange',
      jsonb_build_object('expectedRevision',original_revision,'expectedUnit','Dosen','rule',rule || '{"interval":0}')));
    RAISE EXCEPTION 'Invalid rule edit accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id='food') IS DISTINCT FROM original_stock THEN
    RAISE EXCEPTION 'Rejected edit changed stock';
  END IF;

  -- Explicit unit change with a correctly re-entered rule is one operation.
  request := '{"kind":"stock","id":"food","expected":{"closed":10,"opened":0,"unit":"Dosen"},"changes":{"unit":"Packungen"}}';
  PERFORM public.edit_inventory_item(hid,gen_random_uuid(),request || jsonb_build_object('consumptionRuleChange',
    jsonb_build_object('expectedRevision',original_revision,'expectedUnit','Packungen','rule',rule || '{"quantity":1,"enabled":false}')));
  SELECT r.revision INTO STRICT revision FROM public.inventory_consumption_rules r
    WHERE household_id=hid AND stock_id='food' AND stock_unit='Packungen' AND quantity=1 AND enabled=false;
  IF revision = original_revision THEN RAISE EXCEPTION 'Rule revision was not changed'; END IF;
  request := '{"kind":"stock","id":"food","expected":{"closed":10,"opened":0},"changes":{}}';
  PERFORM public.edit_inventory_item(hid,gen_random_uuid(),request || jsonb_build_object('consumptionRuleChange',
    jsonb_build_object('expectedRevision',revision,'expectedUnit','Packungen','rule',NULL)));
  IF EXISTS(SELECT 1 FROM public.inventory_consumption_rules WHERE household_id=hid AND stock_id='food') THEN
    RAISE EXCEPTION 'Combined delete did not remove the rule';
  END IF;

  -- Pending consumption cannot be applied to a newly edited stock quantity.
  SELECT r.revision INTO STRICT revision FROM public.inventory_consumption_rules r WHERE household_id=hid AND stock_id='pending';
  request := '{"kind":"stock","id":"pending","expected":{"closed":10,"opened":0},"changes":{"closed":3}}';
  BEGIN
    PERFORM public.edit_inventory_item(hid,gen_random_uuid(),request || jsonb_build_object('consumptionRuleChange',
      jsonb_build_object('expectedRevision',revision,'expectedUnit','Dosen','rule',rule)));
    RAISE EXCEPTION 'Pending historical consumption was allowed';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  IF (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='pending') IS DISTINCT FROM '10'::jsonb THEN
    RAISE EXCEPTION 'Rejected pending edit changed inventory';
  END IF;
  PERFORM public.reconcile_inventory_consumption(hid);
  IF (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='pending') IS DISTINCT FROM '6'::jsonb THEN
    RAISE EXCEPTION 'Catch-up quantity incorrect';
  END IF;
  BEGIN
    PERFORM public.create_stock(foreign_hid,gen_random_uuid(),jsonb_build_object('stock',item,'consumptionRuleChange',
      jsonb_build_object('expectedRevision',NULL,'expectedUnit','Dosen','rule',rule)));
    RAISE EXCEPTION 'Foreign household accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: PET-01 atomic product and consumption rule (fixtures rolled back)' AS result;
