-- BUG-143 (08A): explicit purchase of an unlinked, persisted manual item.
-- Legacy v1 compatibility RPC. No storage contract promotion or data migration.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Fixed-package fulfillment shared by reviewed acquisition paths.
-- Use integer physical atoms (mg, microlitres, pieces), never round a
-- culinary quantity into stock packages.
CREATE FUNCTION public._reviewed_purchase_remaining(shopping jsonb, target jsonb, packages numeric)
RETURNS numeric LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  stock_unit text := target->>'unit';
  requirement_unit text := shopping->>'unit';
  package_unit text := target->>'packUnit';
  package_atoms numeric := 1;
  required_atoms numeric;
  factor numeric := 1;
  required_qty numeric;
  max_safe constant numeric := 9007199254740991;
BEGIN
  IF stock_unit IS NULL OR stock_unit NOT IN ('Packungen','Dosen',U&'Gl\00E4ser','Beutel',U&'St\00FCck','Kartons')
     OR packages IS NULL OR packages <= 0 OR packages <> trunc(packages) OR packages > max_safe THEN
    RAISE EXCEPTION 'Invalid acquired packages' USING ERRCODE='22023';
  END IF;
  IF target->'packSize' = 'null'::jsonb AND target->'packUnit' = 'null'::jsonb THEN
    package_unit := NULL;
  ELSE
    IF package_unit IS NULL OR package_unit NOT IN ('g','ml','Stk') THEN
      RAISE EXCEPTION 'Invalid package unit' USING ERRCODE='22023';
    END IF;
    package_atoms := public._inventory_number(target->'packSize',max_safe,false)
      * CASE WHEN package_unit='Stk' THEN 1 ELSE 1000 END;
    IF package_atoms <= 0 OR package_atoms <> trunc(package_atoms) OR package_atoms > max_safe THEN
      RAISE EXCEPTION 'Invalid package size' USING ERRCODE='22023';
    END IF;
  END IF;
  required_qty := public._inventory_number(shopping->'qty',max_safe,false);
  IF required_qty <= 0 THEN RAISE EXCEPTION 'Invalid shopping quantity' USING ERRCODE='22023'; END IF;
  IF requirement_unit IN ('g','kg','ml','l','Stk') THEN
    IF package_unit IS DISTINCT FROM (CASE WHEN requirement_unit IN ('g','kg') THEN 'g'
      WHEN requirement_unit IN ('ml','l') THEN 'ml' ELSE 'Stk' END) THEN
      RAISE EXCEPTION 'Compatible package metadata required' USING ERRCODE='22023';
    END IF;
    factor := CASE WHEN requirement_unit IN ('kg','l') THEN 1000000 WHEN requirement_unit='Stk' THEN 1 ELSE 1000 END;
  ELSE
    IF (requirement_unit IS NOT NULL AND requirement_unit <> stock_unit) OR required_qty <> trunc(required_qty) THEN
      RAISE EXCEPTION 'Incompatible stock requirement' USING ERRCODE='22023';
    END IF;
    factor := package_atoms;
  END IF;
  required_atoms := required_qty * factor;
  IF required_atoms <> trunc(required_atoms) OR required_atoms > max_safe OR packages * package_atoms > max_safe THEN
    RAISE EXCEPTION 'Unsupported quantity precision or overflow' USING ERRCODE='22023';
  END IF;
  RETURN greatest(0, required_atoms - packages * package_atoms) / factor;
END;
$$;
REVOKE ALL ON FUNCTION public._reviewed_purchase_remaining(jsonb,jsonb,numeric) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.confirm_reviewed_shopping_purchase(p_household_id uuid, p_operation_id uuid, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  hid uuid := p_household_id;
  op uuid := p_operation_id;
  request_data jsonb;
  previous public.inventory_operations%ROWTYPE;
  expected jsonb := p_payload->'shopping';
  target jsonb := p_payload->'target';
  shopping jsonb;
  stock jsonb;
  location_name text;
  shopping_id text := expected->>'id';
  stock_id text := target->>'stockId';
  packages numeric;
  remaining numeric;
  closed_count numeric;
  opened_count numeric;
  result_data jsonb;
  movement jsonb;
  max_safe constant numeric := 9007199254740991;
BEGIN
  IF actor IS NULL OR hid IS NULL THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id=hid AND m.user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  IF op IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR p_payload - ARRAY['shopping','target','packages'] <> '{}'::jsonb
    OR jsonb_typeof(expected) IS DISTINCT FROM 'object' OR jsonb_typeof(target) IS DISTINCT FROM 'object'
    OR NOT (expected ?& ARRAY['id','name','qty','unit','done'])
    OR expected - ARRAY['id','name','qty','unit','done'] <> '{}'::jsonb
    OR NOT (target ?& ARRAY['stockId','name','locationId','unit','packSize','packUnit','expiry'])
    OR target - ARRAY['stockId','name','locationId','unit','packSize','packUnit','expiry'] <> '{}'::jsonb
    OR jsonb_typeof(expected->'id') IS DISTINCT FROM 'string'
    OR jsonb_typeof(expected->'name') IS DISTINCT FROM 'string'
    OR jsonb_typeof(expected->'done') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(expected->'unit') NOT IN ('null','string')
    OR jsonb_typeof(target->'stockId') NOT IN ('null','string')
    OR btrim(coalesce(shopping_id,''))='' OR shopping_id ~ '^(bought:|check:|dismiss:)'
    OR jsonb_typeof(target->'name') IS DISTINCT FROM 'string'
    OR btrim(target->>'name')='' OR length(target->>'name')>300
    OR jsonb_typeof(target->'locationId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(target->'unit') IS DISTINCT FROM 'string'
    OR jsonb_typeof(target->'expiry') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'Invalid reviewed purchase' USING ERRCODE='22023';
  END IF;
  packages := public._inventory_number(p_payload->'packages',max_safe,true);
  remaining := public._reviewed_purchase_remaining(expected,target,packages);

  -- Use the same idempotency ledger and household lock as other inventory RPCs.
  request_data := jsonb_build_object('action','confirm_reviewed_shopping_purchase','payload',p_payload);
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(hid,op,actor,request_data) ON CONFLICT ON CONSTRAINT inventory_operations_pkey DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO STRICT previous FROM public.inventory_operations o WHERE o.household_id=hid AND o.operation_id=op;
    IF previous.actor_id<>actor OR previous.request IS DISTINCT FROM request_data THEN
      RAISE EXCEPTION 'Operation ID already used with different input' USING ERRCODE='22023';
    END IF;
    IF previous.result IS NULL THEN RAISE EXCEPTION 'Operation result missing' USING ERRCODE='XX000'; END IF;
    RETURN previous.result || jsonb_build_object('replayed',true);
  END IF;
  PERFORM 1 FROM public.households h WHERE h.id=hid FOR NO KEY UPDATE;
  PERFORM 1 FROM public.household_items i WHERE i.household_id=hid AND i.kind IN ('stock','shopping','cat') ORDER BY i.id FOR UPDATE;
  SELECT i.data INTO shopping FROM public.household_items i WHERE i.household_id=hid AND i.kind='shopping' AND i.id=shopping_id;
  IF NOT FOUND OR shopping->'auto'='true'::jsonb OR coalesce(shopping->>'stockId','')<>''
    OR coalesce(shopping->>'checkedFor','')<>'' OR coalesce(shopping->>'dismissalFor','')<>''
    OR shopping->>'name' IS DISTINCT FROM expected->>'name'
    OR public._shopping_number(shopping->'qty',-1) IS DISTINCT FROM (expected->>'qty')::numeric
    OR nullif(shopping->>'unit','') IS DISTINCT FROM expected->>'unit'
    OR coalesce(shopping->'done','false'::jsonb) IS DISTINCT FROM expected->'done' THEN
    RAISE EXCEPTION 'Shopping item changed; review again' USING ERRCODE='PT409';
  END IF;
  SELECT i.data->>'name' INTO location_name FROM public.household_items i
    WHERE i.household_id=hid AND i.kind='cat' AND i.id=target->>'locationId';
  IF NOT FOUND OR btrim(coalesce(location_name,''))='' OR
    (SELECT count(*) FROM public.household_items i WHERE i.household_id=hid AND i.kind='cat' AND i.data->>'name'=location_name)<>1 THEN
    RAISE EXCEPTION 'Storage location unavailable' USING ERRCODE='PT409';
  END IF;
  IF stock_id IS NOT NULL THEN
    SELECT i.data INTO stock FROM public.household_items i WHERE i.household_id=hid AND i.kind='stock' AND i.id=stock_id;
    IF NOT FOUND OR stock->>'name' IS DISTINCT FROM target->>'name'
      OR stock->>'location' IS DISTINCT FROM location_name OR stock->>'unit' IS DISTINCT FROM target->>'unit'
      OR coalesce(stock->'packSize','null'::jsonb) IS DISTINCT FROM target->'packSize'
      OR coalesce(stock->'packUnit','null'::jsonb) IS DISTINCT FROM target->'packUnit'
      OR coalesce(stock->>'expiry','') IS DISTINCT FROM target->>'expiry' THEN
      RAISE EXCEPTION 'Stock target changed; review again' USING ERRCODE='PT409';
    END IF;
    closed_count := public._inventory_number(stock->'closed',max_safe,true);
    opened_count := public._inventory_number(stock->'opened',max_safe,true);
    IF closed_count+opened_count+packages>max_safe THEN RAISE EXCEPTION 'Stock overflow' USING ERRCODE='22023'; END IF;
    stock := jsonb_set(stock,'{closed}',to_jsonb(closed_count+packages));
    UPDATE public.household_items i SET data=stock,client=NULL WHERE i.household_id=hid AND i.id=stock_id;
  ELSE
    IF target->>'expiry'<>'' OR EXISTS (SELECT 1 FROM public.household_items i
      WHERE i.household_id=hid AND i.kind='stock' AND i.data->>'location'=location_name
        AND lower(btrim(i.data->>'name'))=lower(btrim(target->>'name'))) THEN
      RAISE EXCEPTION 'Select existing stock or review new placement' USING ERRCODE='PT409';
    END IF;
    stock_id := 'reviewed-stock:' || op;
    stock := jsonb_build_object('id',stock_id,'name',btrim(target->>'name'),'location',location_name,
      'unit',target->>'unit','packSize',target->'packSize','packUnit',target->'packUnit',
      'closed',packages,'opened',0,'openedRemaining',NULL,'remainingEstimated',false,
      'min',0,'notes','','expiry','','ean','');
    INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(hid,stock_id,'stock',stock,NULL);
  END IF;
  IF remaining=0 THEN
    DELETE FROM public.household_items i WHERE i.household_id=hid AND i.id=shopping_id AND i.kind='shopping';
  ELSE
    UPDATE public.household_items i SET data=jsonb_set(jsonb_set(shopping,'{qty}',to_jsonb(remaining)),'{done}','false'::jsonb),client=NULL
      WHERE i.household_id=hid AND i.id=shopping_id AND i.kind='shopping';
  END IF;
  movement := public._inventory_workflow_movement(hid,'workflow:'||op||':1',stock,'stock',packages,'in','Eingekauft (Einkaufsliste)');
  result_data := jsonb_build_object('action','confirm_reviewed_shopping_purchase','replayed',false,
    'records',jsonb_build_array(jsonb_build_object('id',stock_id,'kind','stock'),jsonb_build_object('id',shopping_id,'kind','shopping'),movement),
    'used','[]'::jsonb,'missing','[]'::jsonb,'addedPackages',packages,'remainingQuantity',remaining);
  UPDATE public.inventory_operations o SET result=result_data WHERE o.household_id=hid AND o.operation_id=op;
  RETURN result_data;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_reviewed_shopping_purchase(uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.confirm_reviewed_shopping_purchase(uuid,uuid,jsonb) TO authenticated;
COMMIT;
