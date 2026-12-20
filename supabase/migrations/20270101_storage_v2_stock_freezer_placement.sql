-- Move an existing v2 stock row to a configured TK box without moving quantities.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.move_normalized_stock_to_freezer(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'move_normalized_stock_to_freezer';
  stock_id text := p_payload->>'stockId';
  box_id text := p_payload->>'freezerBoxId';
  layout_id text := p_payload->>'freezerLayoutId';
  freezer_location_id text;
  location_count bigint;
  stock jsonb;
  request_data jsonb;
  prior public.inventory_operations%ROWTYPE;
  receipt jsonb;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL OR p_operation_id IS NULL THEN
    RAISE EXCEPTION 'Authentication and operation ID required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_members
    WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=p_household_id AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR p_payload - ARRAY['stockId','freezerLayoutId','freezerBoxId','expectedLocationId','expectedFreezerBoxId'] <> '{}'::jsonb
    OR jsonb_typeof(p_payload->'stockId') IS DISTINCT FROM 'string' OR nullif(btrim(stock_id),'') IS NULL
    OR jsonb_typeof(p_payload->'freezerLayoutId') IS DISTINCT FROM 'string' OR coalesce(layout_id,'') !~ '^freezer-layout:.+$'
    OR jsonb_typeof(p_payload->'freezerBoxId') IS DISTINCT FROM 'string' OR coalesce(box_id,'') !~ '^freezer-box:.+$'
    OR jsonb_typeof(p_payload->'expectedLocationId') IS DISTINCT FROM 'string'
    OR nullif(btrim(p_payload->>'expectedLocationId'),'') IS NULL
    OR coalesce(jsonb_typeof(p_payload->'expectedFreezerBoxId'),'') NOT IN ('string','null')
    OR (p_payload->>'expectedFreezerBoxId' IS NOT NULL AND p_payload->>'expectedFreezerBoxId' !~ '^freezer-box:.+$') THEN
    RAISE EXCEPTION 'Invalid frozen stock placement' USING ERRCODE='22023';
  END IF;
  request_data := jsonb_build_object('action',action_name,'payload',p_payload);
  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result || '{"replayed":true}'::jsonb;
  END IF;

  SELECT data INTO stock FROM public.household_items
    WHERE household_id=p_household_id AND id=stock_id AND kind='stock' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stock not found' USING ERRCODE='P0002'; END IF;
  IF stock->>'locationId' IS DISTINCT FROM p_payload->>'expectedLocationId'
    OR nullif(stock->>'freezerBoxId','') IS DISTINCT FROM p_payload->>'expectedFreezerBoxId' THEN
    RAISE EXCEPTION 'The stock placement changed; reopen the freezer map' USING ERRCODE='PT409';
  END IF;
  PERFORM 1 FROM public.household_items i
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN i.kind='freezer_layout' THEN i.data->'compartments' ELSE '[]'::jsonb END) b
    WHERE i.household_id=p_household_id AND i.kind='freezer_layout' AND i.id=layout_id AND b->>'id'=box_id
    FOR SHARE OF i NOWAIT;
  IF NOT FOUND THEN RAISE EXCEPTION 'Selected box is not in this freezer' USING ERRCODE='PT409'; END IF;

  SELECT count(*),min(id) INTO location_count,freezer_location_id FROM public.household_items
    WHERE household_id=p_household_id AND kind='location' AND data->>'type'='custom'
      AND lower(btrim(data->>'customName'))='gefrierschrank';
  IF location_count>1 THEN
    RAISE EXCEPTION 'There is more than one canonical freezer storage location' USING ERRCODE='PT409';
  END IF;
  IF location_count=0 THEN freezer_location_id := 'loc-'||p_operation_id::text; END IF;
  -- Purchasing uses one placement per product and location. Do not merge,
  -- discard or silently duplicate a placement with existing linked recipes.
  IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=p_household_id
    AND kind='stock' AND id<>stock_id AND data->>'locationId'=freezer_location_id
    AND data->>'productId'=stock->>'productId') THEN
    RAISE EXCEPTION 'This product already has a freezer stock record' USING ERRCODE='PT409';
  END IF;

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  IF location_count=0 THEN
    INSERT INTO public.household_items(household_id,id,kind,data,client)
      VALUES(p_household_id,freezer_location_id,'location',
        jsonb_build_object('id',freezer_location_id,'type','custom','customName','Gefrierschrank'),NULL);
  END IF;
  UPDATE public.household_items SET data=data||jsonb_build_object('locationId',freezer_location_id,'freezerBoxId',box_id),client=NULL
    WHERE household_id=p_household_id AND id=stock_id AND kind='stock';
  receipt := jsonb_build_object('action',action_name,'replayed',false,'stockId',stock_id,'locationId',freezer_location_id,
    'freezerLayoutId',layout_id,'freezerBoxId',box_id,'records',jsonb_build_array(
      jsonb_build_object('id',stock_id,'kind','stock'),jsonb_build_object('id',freezer_location_id,'kind','location')));
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.move_normalized_stock_to_freezer(uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.move_normalized_stock_to_freezer(uuid,uuid,jsonb) TO authenticated;
COMMIT;
