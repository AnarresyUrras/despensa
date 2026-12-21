-- Add pantry location creation and guarded deletion for normalized households.
-- No data is changed by installing this migration. Apply after the rename RPCs.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.manage_normalized_pantry_location(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'manage_normalized_pantry_location';
  mode text := p_payload->>'mode';
  new_name text := p_payload->>'name';
  expected_name text := p_payload->>'expectedName';
  location_id text := p_payload->>'locationId';
  location_data jsonb;
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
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
  -- Same ordering as rename, stock, and purchase writers. Recheck all
  -- dependencies under the household lock, not from the client's snapshot.
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_payload->'mode') IS DISTINCT FROM 'string'
    OR mode NOT IN ('create','delete') THEN
    RAISE EXCEPTION 'Invalid pantry location mutation' USING ERRCODE='22023';
  END IF;
  IF mode='create' THEN
    IF p_payload-ARRAY['mode','name'] <> '{}'::jsonb
      OR jsonb_typeof(p_payload->'name') IS DISTINCT FROM 'string'
      OR nullif(public._pantry_location_trim(new_name),'') IS NULL
      OR new_name IS DISTINCT FROM public._pantry_location_trim(new_name)
      OR lower(new_name)='gefrierschrank' THEN
      RAISE EXCEPTION 'Invalid or reserved pantry location name' USING ERRCODE='22023';
    END IF;
    location_id := 'loc-'||p_operation_id::text;
  ELSE
    IF p_payload-ARRAY['mode','locationId','expectedName'] <> '{}'::jsonb
      OR jsonb_typeof(p_payload->'locationId') IS DISTINCT FROM 'string'
      OR location_id !~ '^loc-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      OR jsonb_typeof(p_payload->'expectedName') IS DISTINCT FROM 'string'
      OR nullif(public._pantry_location_trim(expected_name),'') IS NULL THEN
      RAISE EXCEPTION 'Invalid pantry location deletion' USING ERRCODE='22023';
    END IF;
  END IF;

  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;

  IF mode='create' THEN
    IF EXISTS (SELECT 1 FROM public.household_items i WHERE i.household_id=p_household_id AND
      (i.id=location_id OR (i.kind='location' AND
        lower(public._pantry_location_trim(public._pantry_location_name(i.data,2)))=lower(new_name)))) THEN
      RAISE EXCEPTION 'Duplicate pantry location' USING ERRCODE='PT409';
    END IF;
  ELSE
    SELECT data INTO location_data FROM public.household_items
      WHERE household_id=p_household_id AND kind='location' AND id=location_id FOR UPDATE;
    IF NOT FOUND OR public._pantry_location_name(location_data,2) IS DISTINCT FROM expected_name THEN
      RAISE EXCEPTION 'Location changed; refresh the inventory' USING ERRCODE='PT409';
    END IF;
    IF lower(public._pantry_location_trim(expected_name))='gefrierschrank' THEN
      RAISE EXCEPTION 'The freezer location is reserved' USING ERRCODE='22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.household_items i
      WHERE i.household_id=p_household_id AND (
        (i.kind='stock' AND i.data->>'locationId'=location_id)
        OR (i.kind IN ('category','product') AND i.data->>'defaultLocationId'=location_id)
        OR (i.kind='kitchen_layout' AND jsonb_path_exists(i.data,
          '$.walls[*].furniture[*] ? (@.locationId == $wanted)',jsonb_build_object('wanted',location_id)))
      )
    ) THEN
      RAISE EXCEPTION 'Pantry location is in use' USING ERRCODE='PT409';
    END IF;
  END IF;

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  IF mode='create' THEN
    INSERT INTO public.household_items(household_id,id,kind,data,client)
      VALUES(p_household_id,location_id,'location',
        jsonb_build_object('id',location_id,'type','custom','customName',new_name),NULL);
  ELSE
    DELETE FROM public.household_items
      WHERE household_id=p_household_id AND kind='location' AND id=location_id;
  END IF;

  SET CONSTRAINTS ALL IMMEDIATE;
  receipt := jsonb_build_object('action',action_name,'mode',mode,'locationId',location_id,'replayed',false,
    'records',jsonb_build_array(jsonb_build_object('id',location_id,'kind','location')),
    'used','[]'::jsonb,'missing','[]'::jsonb);
  UPDATE public.inventory_operations SET result=receipt
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.manage_normalized_pantry_location(uuid,uuid,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.manage_normalized_pantry_location(uuid,uuid,jsonb)
  TO authenticated;

COMMIT;
