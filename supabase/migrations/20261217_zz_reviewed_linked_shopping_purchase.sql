-- BUG-143 (08B): extend the reviewed purchase RPC to linked manual and
-- derived stock requirements. Existing 08A requests and ledger receipts
-- keep their original shape. No normalized storage activation.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.confirm_reviewed_shopping_purchase(p_household_id uuid, p_operation_id uuid, p_payload jsonb)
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
  linked boolean := expected ? 'stockId';
  automatic boolean := expected ? 'automatic';
  records jsonb;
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
    OR expected - ARRAY['id','name','qty','unit','done','stockId','automatic'] <> '{}'::jsonb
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
  IF (linked AND (jsonb_typeof(expected->'stockId') IS DISTINCT FROM 'string'
      OR btrim(coalesce(expected->>'stockId',''))='' OR expected->>'stockId' IS DISTINCT FROM stock_id
      OR expected->'done' IS DISTINCT FROM 'false'::jsonb OR expected->>'unit' IS DISTINCT FROM target->>'unit'))
    OR (automatic AND (NOT linked OR expected->'automatic' IS DISTINCT FROM 'true'::jsonb OR shopping_id IS DISTINCT FROM 'auto:'||stock_id)) THEN
    RAISE EXCEPTION 'Invalid linked shopping target' USING ERRCODE='22023';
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
  IF automatic THEN
    -- Derived requirements depend on confirmed stock and the live cooking
    -- plan, not an old materialized shopping row. Household locking
    -- serializes changes to these source records and user decisions.
    IF (shopping IS NOT NULL AND (shopping->'auto' IS DISTINCT FROM 'true'::jsonb
          OR shopping->>'stockId' IS DISTINCT FROM stock_id))
      OR expected->>'name' IS DISTINCT FROM target->>'name'
      OR NOT EXISTS (SELECT 1 FROM public._shopping_requirements_for_checks(hid) r
        WHERE r.requirement_id=shopping_id AND r.quantity=(expected->>'qty')::numeric
          AND r.unit_name IS NOT DISTINCT FROM expected->>'unit')
      OR EXISTS (SELECT 1 FROM public.household_items d WHERE d.household_id=hid AND d.kind='shopping'
        AND d.id='dismiss:'||shopping_id AND d.data->>'dismissalFor'=shopping_id
        AND public._shopping_number(d.data->'dismissedUntil',0)>extract(epoch FROM statement_timestamp())*1000) THEN
      RAISE EXCEPTION 'Shopping requirement changed; review again' USING ERRCODE='PT409';
    END IF;
  ELSIF shopping IS NULL OR shopping->'auto'='true'::jsonb
    OR nullif(shopping->>'stockId','') IS DISTINCT FROM expected->>'stockId'
    OR coalesce(shopping->>'checkedFor','')<>'' OR coalesce(shopping->>'dismissalFor','')<>''
    OR shopping->>'name' IS DISTINCT FROM expected->>'name'
    OR public._shopping_number(shopping->'qty',-1) IS DISTINCT FROM (expected->>'qty')::numeric
    OR ((NOT linked OR shopping_id LIKE 'restock:%' OR nullif(shopping->>'unit','') IS NOT NULL) AND nullif(shopping->>'unit','') IS DISTINCT FROM expected->>'unit')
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
  IF automatic THEN
    -- Do not persist a residual derived requirement: project it from the
    -- new stock. Preserve old completed history if one still exists.
    DELETE FROM public.household_items i WHERE i.household_id=hid AND i.kind='shopping' AND i.id=shopping_id
      AND i.data->'auto'='true'::jsonb AND i.data->'done' IS DISTINCT FROM 'true'::jsonb;
  ELSIF remaining=0 THEN
    DELETE FROM public.household_items i WHERE i.household_id=hid AND i.id=shopping_id AND i.kind='shopping';
  ELSE
    UPDATE public.household_items i SET data=jsonb_set(jsonb_set(shopping,'{qty}',to_jsonb(remaining)),'{done}','false'::jsonb),client=NULL
      WHERE i.household_id=hid AND i.id=shopping_id AND i.kind='shopping';
  END IF;
  movement := public._inventory_workflow_movement(hid,'workflow:'||op||':1',stock,'stock',packages,'in','Eingekauft (Einkaufsliste)');
  records := jsonb_build_array(jsonb_build_object('id',stock_id,'kind','stock'),
    jsonb_build_object('id',shopping_id,'kind','shopping'),movement);
  IF linked THEN
    DELETE FROM public.household_items i WHERE i.household_id=hid AND i.kind='shopping'
      AND i.id='check:'||shopping_id AND i.data->>'checkedFor'=shopping_id;
    -- The client reconciles both existing and absent rows, including a
    -- check cleared by the same transaction.
    records := records || jsonb_build_array(jsonb_build_object('id','check:'||shopping_id,'kind','shopping'));
  END IF;
  result_data := jsonb_build_object('action','confirm_reviewed_shopping_purchase','replayed',false,
    'records',records,
    'used','[]'::jsonb,'missing','[]'::jsonb,'addedPackages',packages,'remainingQuantity',remaining);
  UPDATE public.inventory_operations o SET result=result_data WHERE o.household_id=hid AND o.operation_id=op;
  RETURN result_data;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_reviewed_shopping_purchase(uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.confirm_reviewed_shopping_purchase(uuid,uuid,jsonb) TO authenticated;
COMMIT;
