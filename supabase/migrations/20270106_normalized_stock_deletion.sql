-- Add v2 stock-placement deletion. Never delete the product or its history.
-- Installing this migration does not mutate any household data.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.delete_normalized_stock(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'delete_normalized_stock';
  max_safe constant numeric := 9007199254740991;
  target_stock_id text := p_payload->>'stockId';
  expected jsonb := p_payload->'expected';
  observed jsonb;
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
  prior public.inventory_operations%ROWTYPE;
  stock jsonb;
  product jsonb;
  location jsonb;
  product_id text;
  quantity numeric;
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

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR p_payload-ARRAY['stockId','expected']<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'stockId') IS DISTINCT FROM 'string'
    OR nullif(btrim(target_stock_id),'') IS NULL OR jsonb_typeof(expected) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid normalized stock deletion' USING ERRCODE='22023';
  END IF;
  SELECT * INTO prior FROM public.inventory_operations WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;

  SELECT data INTO stock FROM public.household_items
    WHERE household_id=p_household_id AND kind='stock' AND id=target_stock_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stock changed; refresh the inventory' USING ERRCODE='PT409'; END IF;
  product_id := stock->>'productId';
  SELECT data INTO STRICT product FROM public.household_items
    WHERE household_id=p_household_id AND kind='product' AND id=product_id FOR KEY SHARE;
  SELECT data INTO STRICT location FROM public.household_items
    WHERE household_id=p_household_id AND kind='location' AND id=stock->>'locationId' FOR KEY SHARE;
  observed := jsonb_build_object(
    'productId',product_id,'locationId',stock->>'locationId','freezerBoxId',nullif(stock->>'freezerBoxId',''),
    'name',product->>'name','stockUnit',product->>'stockUnit','packSize',product->'packSize','packUnit',product->>'packUnit',
    'closed',stock->'closed','opened',stock->'opened','min',stock->'min','openedRemaining',stock->'openedRemaining',
    'remainingEstimated',coalesce(stock->'remainingEstimated','false'::jsonb),
    'expiry',coalesce(stock->>'expiry',''),'notes',coalesce(stock->>'notes',''));
  IF observed IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'Stock changed; refresh the inventory' USING ERRCODE='PT409';
  END IF;

  -- A live shopping link needs exactly this stock row. Keeping it unchanged
  -- protects intended purchases and avoids an invalid normalized snapshot.
  IF EXISTS(SELECT 1 FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='shopping'
    AND i.data->>'stockId'=target_stock_id AND i.data->'done' IS DISTINCT FROM 'true'::jsonb) THEN
    RAISE EXCEPTION 'Stock is linked to an open shopping item' USING ERRCODE='PT409';
  END IF;
  -- Deleting the stock would cascade into rule, restock episodes and mail
  -- history, even when the rule is disabled. Preserve them all.
  IF EXISTS(SELECT 1 FROM public.inventory_consumption_rules r
    WHERE r.household_id=p_household_id AND r.stock_id=target_stock_id) THEN
    RAISE EXCEPTION 'Stock is linked to a consumption rule' USING ERRCODE='PT409';
  END IF;

  quantity := public._inventory_number(stock->'closed',max_safe,true)
    + public._inventory_number(stock->'opened',max_safe,true);
  IF quantity>max_safe THEN RAISE EXCEPTION 'Stock amount exceeds safe range' USING ERRCODE='22023'; END IF;
  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  records := jsonb_build_array(jsonb_build_object('id',target_stock_id,'kind','stock'));
  DELETE FROM public.household_items WHERE household_id=p_household_id AND kind='stock' AND id=target_stock_id;
  IF quantity>0 THEN
    records := records||jsonb_build_array(public._inventory_workflow_movement(p_household_id,'op:'||p_operation_id,
      jsonb_build_object('name',product->>'name','unit',CASE product->>'stockUnit'
        WHEN 'packages' THEN 'Packungen' WHEN 'cans' THEN 'Dosen' WHEN 'jars' THEN 'Gläser'
        WHEN 'bags' THEN 'Beutel' WHEN 'pieces' THEN 'Stück' WHEN 'cartons' THEN 'Kartons' END,
        'location',public._pantry_location_name(location,2)),
      'stock',quantity,'out','Produkt gelöscht'));
  END IF;

  receipt := jsonb_build_object('action',action_name,'replayed',false,'stockId',target_stock_id,
    'quantity',quantity,'records',records,'used','[]'::jsonb,'missing','[]'::jsonb);
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_normalized_stock(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.delete_normalized_stock(uuid,uuid,jsonb) TO authenticated;
COMMIT;
