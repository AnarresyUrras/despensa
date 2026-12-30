-- Atomically relocate pantry stock within one V2 household. No existing data
-- changes on installation. This follows the normalized outbox write guards.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.move_normalized_pantry_stock(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'move_normalized_pantry_stock';
  max_safe constant numeric := 9007199254740991;
  keys constant text[] := ARRAY['stockId','expected','locationId','destination','closed','opened','openedRemaining'];
  source_id text := p_payload->>'stockId';
  location_id text := p_payload->>'locationId';
  expected jsonb := p_payload->'expected';
  destination jsonb := p_payload->'destination';
  source jsonb;
  target jsonb;
  product jsonb;
  from_location jsonb;
  to_location jsonb;
  observed jsonb;
  product_id text;
  target_id text;
  location_count bigint;
  prior public.inventory_operations%ROWTYPE;
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
  source_closed numeric;
  source_opened numeric;
  target_closed numeric := 0;
  target_opened numeric := 0;
  move_closed numeric;
  move_opened numeric;
  pack_size numeric;
  source_remaining numeric;
  target_remaining numeric;
  move_remaining numeric;
  new_source_remaining numeric;
  new_target_remaining numeric;
  all_moved boolean;
  source_deleted boolean := false;
  source_estimated boolean;
  target_estimated boolean;
  stock_unit text;
  records jsonb;
  receipt jsonb;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL OR p_operation_id IS NULL THEN
    RAISE EXCEPTION 'Authentication and operation ID required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=p_household_id AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR NOT p_payload ?& keys OR p_payload-keys<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'stockId') IS DISTINCT FROM 'string' OR nullif(btrim(source_id),'') IS NULL
    OR jsonb_typeof(p_payload->'locationId') IS DISTINCT FROM 'string' OR location_id !~ '^loc-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    OR jsonb_typeof(expected) IS DISTINCT FROM 'object'
    OR (destination IS DISTINCT FROM 'null'::jsonb AND (
      jsonb_typeof(destination) IS DISTINCT FROM 'object' OR NOT destination ?& ARRAY['stockId','expected']
      OR destination-ARRAY['stockId','expected']<>'{}'::jsonb
      OR jsonb_typeof(destination->'stockId') IS DISTINCT FROM 'string'
      OR jsonb_typeof(destination->'expected') IS DISTINCT FROM 'object')) THEN
    RAISE EXCEPTION 'Invalid pantry stock transfer' USING ERRCODE='22023';
  END IF;
  move_closed := public._inventory_number(p_payload->'closed',max_safe,true);
  move_opened := public._inventory_number(p_payload->'opened',max_safe,true);
  IF move_closed+move_opened NOT BETWEEN 1 AND max_safe THEN
    RAISE EXCEPTION 'Invalid transfer quantity' USING ERRCODE='22023';
  END IF;
  SELECT * INTO prior FROM public.inventory_operations WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;

  SELECT data INTO source FROM public.household_items
    WHERE household_id=p_household_id AND kind='stock' AND id=source_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stock changed; refresh the inventory' USING ERRCODE='PT409'; END IF;
  product_id := source->>'productId';
  SELECT data INTO STRICT product FROM public.household_items
    WHERE household_id=p_household_id AND kind='product' AND id=product_id FOR KEY SHARE;
  SELECT data INTO STRICT from_location FROM public.household_items
    WHERE household_id=p_household_id AND kind='location' AND id=source->>'locationId' FOR KEY SHARE;
  SELECT data INTO to_location FROM public.household_items
    WHERE household_id=p_household_id AND kind='location' AND id=location_id FOR KEY SHARE;
  IF NOT FOUND OR source->>'locationId'=location_id OR nullif(source->>'freezerBoxId','') IS NOT NULL
    OR lower(public._pantry_location_trim(public._pantry_location_name(from_location,2)))='gefrierschrank'
    OR lower(public._pantry_location_trim(public._pantry_location_name(to_location,2)))='gefrierschrank' THEN
    RAISE EXCEPTION 'Pantry destination unavailable' USING ERRCODE='PT409';
  END IF;

  observed := jsonb_build_object(
    'productId',product_id,'locationId',source->>'locationId','freezerBoxId',nullif(source->>'freezerBoxId',''),
    'name',product->>'name','stockUnit',product->>'stockUnit','packSize',product->'packSize','packUnit',product->>'packUnit',
    'closed',source->'closed','opened',source->'opened','min',source->'min','openedRemaining',source->'openedRemaining',
    'remainingEstimated',coalesce(source->'remainingEstimated','false'::jsonb),
    'expiry',coalesce(source->>'expiry',''),'notes',coalesce(source->>'notes',''));
  IF observed IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Source stock changed; refresh the inventory' USING ERRCODE='PT409'; END IF;
  source_closed := public._inventory_number(source->'closed',max_safe,true);
  source_opened := public._inventory_number(source->'opened',max_safe,true);
  IF move_closed>source_closed OR move_opened>source_opened THEN RAISE EXCEPTION 'Transfer exceeds stock' USING ERRCODE='22023'; END IF;
  all_moved := move_closed=source_closed AND move_opened=source_opened;
  stock_unit := product->>'stockUnit';
  pack_size := (product->>'packSize')::numeric;
  source_remaining := (source->>'openedRemaining')::numeric;
  source_estimated := source->'remainingEstimated'='true'::jsonb;
  IF p_payload->'openedRemaining' IS DISTINCT FROM 'null'::jsonb THEN
    move_remaining := public._inventory_number(p_payload->'openedRemaining',max_safe,product->>'packUnit'='pieces');
  END IF;
  IF move_opened=0 OR source_remaining IS NULL THEN
    IF move_remaining IS NOT NULL THEN RAISE EXCEPTION 'Unexpected moved opened remainder' USING ERRCODE='22023'; END IF;
  ELSIF move_opened=source_opened THEN
    IF move_remaining IS DISTINCT FROM source_remaining THEN RAISE EXCEPTION 'Opened remainder must be conserved' USING ERRCODE='22023'; END IF;
  ELSIF move_remaining IS NULL OR move_remaining>source_remaining OR move_remaining>move_opened*pack_size
    OR source_remaining-move_remaining>(source_opened-move_opened)*pack_size THEN
    RAISE EXCEPTION 'Invalid split opened remainder' USING ERRCODE='22023';
  END IF;

  SELECT count(*),min(id) INTO location_count,target_id FROM public.household_items
    WHERE household_id=p_household_id AND kind='stock' AND data->>'productId'=product_id AND data->>'locationId'=location_id;
  IF location_count>1 OR (location_count=0 AND destination IS DISTINCT FROM 'null'::jsonb)
    OR (location_count=1 AND (destination='null'::jsonb OR target_id IS DISTINCT FROM destination->>'stockId')) THEN
    RAISE EXCEPTION 'Destination stock changed; refresh the inventory' USING ERRCODE='PT409';
  END IF;

  IF location_count=1 THEN
    SELECT data INTO STRICT target FROM public.household_items
      WHERE household_id=p_household_id AND kind='stock' AND id=target_id FOR UPDATE;
    observed := jsonb_build_object(
      'productId',product_id,'locationId',target->>'locationId','freezerBoxId',nullif(target->>'freezerBoxId',''),
      'name',product->>'name','stockUnit',stock_unit,'packSize',product->'packSize','packUnit',product->>'packUnit',
      'closed',target->'closed','opened',target->'opened','min',target->'min','openedRemaining',target->'openedRemaining',
      'remainingEstimated',coalesce(target->'remainingEstimated','false'::jsonb),
      'expiry',coalesce(target->>'expiry',''),'notes',coalesce(target->>'notes',''));
    IF observed IS DISTINCT FROM destination->'expected' OR nullif(target->>'freezerBoxId','') IS NOT NULL
      OR coalesce(target->>'expiry','') IS DISTINCT FROM coalesce(source->>'expiry','')
      OR coalesce(target->>'notes','') IS DISTINCT FROM coalesce(source->>'notes','') THEN
      RAISE EXCEPTION 'Destination metadata changed or incompatible; review expiry and notes' USING ERRCODE='PT409';
    END IF;
    IF all_moved AND ((source->>'min')::numeric>0 OR EXISTS(
      SELECT 1 FROM public.household_items WHERE household_id=p_household_id AND kind='shopping'
        AND data->>'stockId'=source_id AND data->'done' IS DISTINCT FROM 'true'::jsonb
    ) OR EXISTS(SELECT 1 FROM public.inventory_consumption_rules WHERE household_id=p_household_id AND stock_id=source_id)) THEN
      RAISE EXCEPTION 'Source stock has restock settings or an active shopping link; cannot merge' USING ERRCODE='PT409';
    END IF;
    target_closed := public._inventory_number(target->'closed',max_safe,true);
    target_opened := public._inventory_number(target->'opened',max_safe,true);
    target_remaining := (target->>'openedRemaining')::numeric;
    target_estimated := target->'remainingEstimated'='true'::jsonb;
    IF target_opened>0 AND move_opened>0 AND (target_remaining IS NULL)<>(move_remaining IS NULL) THEN
      RAISE EXCEPTION 'Cannot merge known and unknown opened contents' USING ERRCODE='PT409';
    END IF;
    IF target_closed+target_opened+move_closed+move_opened>max_safe OR
        (target_closed+target_opened+move_closed+move_opened)*pack_size>max_safe THEN
      RAISE EXCEPTION 'Stock count exceeds safe range' USING ERRCODE='22023';
    END IF;
  ELSE
    target_id := CASE WHEN all_moved THEN source_id ELSE 'stock-'||p_operation_id::text END;
  END IF;

  new_source_remaining := CASE WHEN source_opened=move_opened THEN NULL WHEN move_opened=0 THEN source_remaining
    ELSE source_remaining-move_remaining END;
  new_target_remaining := CASE WHEN move_opened=0 THEN target_remaining WHEN target_opened=0 THEN move_remaining
    WHEN move_remaining IS NULL THEN NULL ELSE target_remaining+move_remaining END;

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id) VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request) VALUES(p_household_id,p_operation_id,actor,request_data);
  records := jsonb_build_array(jsonb_build_object('id',source_id,'kind','stock'));
  IF all_moved AND location_count=0 THEN
    UPDATE public.household_items SET data=data||jsonb_build_object('locationId',location_id),client=NULL
      WHERE household_id=p_household_id AND kind='stock' AND id=source_id;
  ELSE
    IF all_moved THEN
      DELETE FROM public.household_items WHERE household_id=p_household_id AND kind='stock' AND id=source_id;
      source_deleted:=true;
    ELSE
      UPDATE public.household_items SET data=data||jsonb_build_object('closed',source_closed-move_closed,
        'opened',source_opened-move_opened,'openedRemaining',new_source_remaining,
        'remainingEstimated',coalesce(source_estimated,false) AND new_source_remaining IS NOT NULL),client=NULL
      WHERE household_id=p_household_id AND kind='stock' AND id=source_id;
    END IF;
    IF location_count=0 THEN
      INSERT INTO public.household_items(household_id,id,kind,data,client)
        VALUES(p_household_id,target_id,'stock',(source-'freezerBoxId')||jsonb_build_object(
          'id',target_id,'locationId',location_id,'closed',move_closed,'opened',move_opened,'openedRemaining',move_remaining,
          'remainingEstimated',coalesce(source_estimated,false) AND move_remaining IS NOT NULL,'min',0),NULL);
    ELSE
      UPDATE public.household_items SET data=data||jsonb_build_object('closed',target_closed+move_closed,
        'opened',target_opened+move_opened,'openedRemaining',new_target_remaining,
        'remainingEstimated',new_target_remaining IS NOT NULL AND (coalesce(target_estimated,false) OR
          (move_opened>0 AND coalesce(source_estimated,false)))),client=NULL
      WHERE household_id=p_household_id AND id=target_id AND kind='stock';
    END IF;
    records:=records||jsonb_build_array(jsonb_build_object('id',target_id,'kind','stock'));
  END IF;
  records:=records||jsonb_build_array(public._inventory_workflow_movement(p_household_id,'op:'||p_operation_id,
    jsonb_build_object('name',product->>'name','unit',CASE stock_unit WHEN 'packages' THEN 'Packungen' WHEN 'cans' THEN 'Dosen'
      WHEN 'jars' THEN 'Gläser' WHEN 'bags' THEN 'Beutel' WHEN 'pieces' THEN 'Stück' WHEN 'cartons' THEN 'Kartons' END,
      'location',public._pantry_location_name(from_location,2)||' → '||public._pantry_location_name(to_location,2)),
    'stock',move_closed+move_opened,'move',''));
  receipt:=jsonb_build_object('action',action_name,'replayed',false,'stockId',source_id,'destinationStockId',target_id,
    'sourceDeleted',source_deleted,'locationId',location_id,'closed',move_closed,'opened',move_opened,
    'openedRemaining',move_remaining,'records',records);
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.move_normalized_pantry_stock(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.move_normalized_pantry_stock(uuid,uuid,jsonb) TO authenticated;
COMMIT;
