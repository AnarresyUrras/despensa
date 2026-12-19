-- BUG-143: a narrow adjustment for existing closed pantry packages in v2.
-- No activation, legacy migration or change to opened quantities.
BEGIN;
CREATE FUNCTION public.adjust_normalized_closed_stock(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'adjust_normalized_closed_stock';
  max_safe constant numeric := 9007199254740991;
  stock_id text := p_payload->>'stockId';
  movement_id text := 'op:' || p_operation_id;
  request_data jsonb;
  prior public.inventory_operations%ROWTYPE;
  stock_data jsonb;
  movement_item jsonb;
  movement_record jsonb;
  delta numeric;
  next_closed numeric;
  receipt jsonb;
BEGIN
  IF actor IS NULL OR p_operation_id IS NULL THEN
    RAISE EXCEPTION 'Authentication and operation ID required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members
    WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=p_household_id AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE = 'PT426'; END IF;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_payload->'stockId') IS DISTINCT FROM 'string'
    OR nullif(btrim(stock_id),'') IS NULL
    OR jsonb_typeof(p_payload->'delta') IS DISTINCT FROM 'number'
    OR p_payload - ARRAY['stockId','delta'] <> '{}'::jsonb THEN
    RAISE EXCEPTION 'Invalid closed stock adjustment' USING ERRCODE = '22023';
  END IF;
  delta := (p_payload->>'delta')::numeric;
  IF delta=0 OR delta<>trunc(delta) OR delta NOT BETWEEN -2147483648 AND 2147483647 THEN
    RAISE EXCEPTION 'Invalid closed stock delta' USING ERRCODE = '22023';
  END IF;
  request_data := jsonb_build_object('action',action_name,'payload',p_payload);
  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data
      OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE = '22023';
    END IF;
    RETURN prior.result || '{"replayed":true}'::jsonb;
  END IF;

  SELECT data INTO stock_data FROM public.household_items
    WHERE household_id=p_household_id AND id=stock_id AND kind='stock' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stock not found' USING ERRCODE = 'P0002'; END IF;
  next_closed := public._inventory_number(stock_data->'closed',max_safe,true) + delta;
  IF next_closed<0 OR next_closed+public._inventory_number(stock_data->'opened',max_safe,true)>max_safe THEN
    RAISE EXCEPTION 'Invalid closed stock quantity' USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_build_object('name',p.data->>'name',
    'unit',CASE p.data->>'stockUnit'
      WHEN 'packages' THEN 'Packungen' WHEN 'cans' THEN 'Dosen'
      WHEN 'jars' THEN 'Gläser' WHEN 'bags' THEN 'Beutel'
      WHEN 'pieces' THEN 'Stück' WHEN 'cartons' THEN 'Kartons' END,
    'location',coalesce(l.data->>'customName',CASE l.data->>'type'
      WHEN 'cabinet' THEN 'Schrank '||(l.data->>'number')
      WHEN 'refrigerator' THEN 'Kühlschrank' END))
    INTO STRICT movement_item FROM public.household_items p, public.household_items l
    WHERE p.household_id=p_household_id AND p.kind='product' AND p.id=stock_data->>'productId'
      AND l.household_id=p_household_id AND l.kind='location' AND l.id=stock_data->>'locationId';

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES (p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES (p_household_id,p_operation_id,actor,request_data);
  UPDATE public.household_items SET data=jsonb_set(data,'{closed}',to_jsonb(next_closed))
    WHERE household_id=p_household_id AND id=stock_id;
  movement_record := public._inventory_workflow_movement(p_household_id,movement_id,
    movement_item,'stock',abs(delta),CASE WHEN delta<0 THEN 'out' ELSE 'in' END,
    'geschlossene Packung');

  receipt := jsonb_build_object('action',action_name,'replayed',false,'closed',next_closed,
    'records',jsonb_build_array(jsonb_build_object('id',stock_id,'kind','stock'),movement_record));
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;
REVOKE ALL ON FUNCTION public.adjust_normalized_closed_stock(uuid,uuid,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.adjust_normalized_closed_stock(uuid,uuid,jsonb)
  TO authenticated;
COMMIT;
