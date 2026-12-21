-- Present one portion unit in v2. Existing counts and locations are not rewritten.
-- The old M/S call contract remains valid for queued operations and old clients.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.adjust_normalized_freezer_portion(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'adjust_normalized_freezer_portion';
  meal_id text := p_payload->>'mealId';
  size_code text := p_payload->>'size';
  delta integer;
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
  prior public.inventory_operations%ROWTYPE;
  meal jsonb;
  changed jsonb;
  deduction jsonb;
  movement_item jsonb;
  movement_record jsonb;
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
    OR p_payload-ARRAY['mealId','size','delta']<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'mealId') IS DISTINCT FROM 'string'
    OR nullif(btrim(meal_id),'') IS NULL OR char_length(meal_id)>1024
    OR jsonb_typeof(p_payload->'size') IS DISTINCT FROM 'string' OR size_code NOT IN ('M','S','any')
    OR jsonb_typeof(p_payload->'delta') IS DISTINCT FROM 'number'
    OR (p_payload->'delta') NOT IN ('1'::jsonb,'-1'::jsonb) THEN
    RAISE EXCEPTION 'Invalid freezer portion adjustment' USING ERRCODE='22023';
  END IF;
  delta := (p_payload->>'delta')::numeric::integer;

  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;

  SELECT data INTO meal FROM public.household_items
    WHERE household_id=p_household_id AND id=meal_id AND kind='meal' FOR UPDATE;
  IF NOT FOUND OR meal->>'id' IS DISTINCT FROM meal_id THEN
    RAISE EXCEPTION 'Freezer entry changed; refresh the inventory' USING ERRCODE='PT409';
  END IF;
  IF delta=1 THEN
    -- Keep the established primary allocation (or the retained address of an empty dish).
    changed := public._freezer_add_locations(meal,CASE WHEN size_code<>'S' THEN 1 ELSE 0 END,
      CASE WHEN size_code='S' THEN 1 ELSE 0 END);
    movement_item := changed;
  ELSE
    -- Keep the established preferred-freezer ordering. Never substitute the other size.
    deduction := public._freezer_consume_locations(p_household_id,meal,1,nullif(size_code,'any'));
    IF deduction->'shortfall' IS DISTINCT FROM '0'::jsonb THEN
      RAISE EXCEPTION 'This portion size is no longer available' USING ERRCODE='PT409';
    END IF;
    changed := deduction->'meal';
    movement_item := meal||jsonb_build_object('location',deduction#>>'{deducted,0,location}');
  END IF;

  INSERT INTO public.household_storage_v2_transactions VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  UPDATE public.household_items SET data=changed,client=NULL
    WHERE household_id=p_household_id AND id=meal_id AND kind='meal';
  movement_record := public._inventory_workflow_movement(p_household_id,'op:'||p_operation_id,
    movement_item,'freezer',1,CASE WHEN delta=1 THEN 'in' ELSE 'out' END,
    concat_ws(' · ',CASE WHEN delta=-1 AND changed->'portions'='0'::jsonb THEN 'Letzte Portion' END,
      CASE WHEN size_code<>'any' THEN 'Größe '||size_code END));
  receipt := jsonb_build_object('action',action_name,'replayed',false,'mealId',meal_id,'size',size_code,'delta',delta,
    'records',jsonb_build_array(jsonb_build_object('id',meal_id,'kind','meal'),movement_record));
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

CREATE FUNCTION public.transfer_normalized_freezer_portions(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'transfer_normalized_freezer_portions';
  meal_id text := p_payload->>'id';
  source_address jsonb := p_payload->'source';
  destination jsonb := p_payload->'destination';
  destination_box text := destination->>'box';
  destination_name text;
  requested numeric;
  medium_count numeric;
  meal jsonb;
  changed jsonb;
  snapshot jsonb;
  source_entry jsonb;
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
  prior public.inventory_operations%ROWTYPE;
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
    OR p_payload-ARRAY['id','expectedLocations','source','destination','total']<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'id') IS DISTINCT FROM 'string' OR nullif(btrim(meal_id),'') IS NULL OR length(meal_id)>1024
    OR jsonb_typeof(p_payload->'expectedLocations') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_payload->'total') IS DISTINCT FROM 'number'
    OR jsonb_typeof(source_address) IS DISTINCT FROM 'object' OR source_address-ARRAY['location','box']<>'{}'::jsonb
    OR jsonb_typeof(destination) IS DISTINCT FROM 'object' OR destination-ARRAY['location','box']<>'{}'::jsonb
    OR jsonb_typeof(source_address->'location') IS DISTINCT FROM 'string'
    OR jsonb_typeof(source_address->'box') IS DISTINCT FROM 'string'
    OR jsonb_typeof(destination->'location') IS DISTINCT FROM 'string'
    OR jsonb_typeof(destination->'box') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'Invalid portion transfer' USING ERRCODE='22023';
  END IF;
  requested := public._inventory_number(p_payload->'total',9007199254740991,true);
  IF requested=0 THEN RAISE EXCEPTION 'Select at least one portion' USING ERRCODE='22023'; END IF;

  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;

  SELECT data INTO meal FROM public.household_items
    WHERE household_id=p_household_id AND id=meal_id AND kind='meal' FOR UPDATE;
  IF NOT FOUND OR meal->>'id' IS DISTINCT FROM meal_id THEN
    RAISE EXCEPTION 'Freezer entry changed; refresh the inventory' USING ERRCODE='PT409';
  END IF;
  snapshot := public._freezer_read_locations(meal);
  IF snapshot IS DISTINCT FROM p_payload->'expectedLocations' THEN
    RAISE EXCEPTION 'Portion locations changed; reopen the transfer form' USING ERRCODE='PT409';
  END IF;
  SELECT entry INTO source_entry FROM jsonb_array_elements(snapshot) entry
    WHERE public._freezer_location_key(entry)=public._freezer_location_key(source_address);
  IF NOT FOUND OR requested>(source_entry->>'medium')::numeric+(source_entry->>'small')::numeric THEN
    RAISE EXCEPTION 'Not enough portions at the source' USING ERRCODE='PT409';
  END IF;
  IF destination_box<>'' THEN
    SELECT i.data->>'name' INTO destination_name FROM public.household_items i
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN i.kind='freezer_layout' THEN i.data->'compartments' ELSE '[]'::jsonb END) b
      WHERE i.household_id=p_household_id AND i.kind='freezer_layout' AND b->>'id'=destination_box;
    IF NOT FOUND THEN RAISE EXCEPTION 'Destination compartment no longer exists' USING ERRCODE='PT409'; END IF;
    destination := jsonb_build_object('location',destination_name,'box',destination_box);
  ELSIF destination->>'location'<>'' AND NOT EXISTS (SELECT 1 FROM public.household_items
    WHERE household_id=p_household_id AND kind='freezer_layout' AND data->>'name'=destination->>'location') THEN
    RAISE EXCEPTION 'Destination freezer no longer exists' USING ERRCODE='PT409';
  END IF;

  -- Move the chosen total; keep the old breakdown intact for storage compatibility.
  medium_count := least(requested,(source_entry->>'medium')::numeric);
  changed := public._freezer_transfer_locations(meal,source_address,destination,medium_count,requested-medium_count);
  INSERT INTO public.household_storage_v2_transactions VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  UPDATE public.household_items SET data=changed,client=NULL
    WHERE household_id=p_household_id AND id=meal_id AND kind='meal';
  receipt := jsonb_build_object('action',action_name,'replayed',false,'mealId',meal_id,'total',requested,
    'records',jsonb_build_array(jsonb_build_object('id',meal_id,'kind','meal')));
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.adjust_normalized_freezer_portion(uuid,uuid,jsonb),
  public.transfer_normalized_freezer_portions(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.adjust_normalized_freezer_portion(uuid,uuid,jsonb),
  public.transfer_normalized_freezer_portions(uuid,uuid,jsonb) TO authenticated;
COMMIT;
