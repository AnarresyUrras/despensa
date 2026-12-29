-- #295: add an explicit, atomic V2 save operation. Keep the existing RPC
-- unchanged for older clients. Provenance lives only in server-written durable
-- operation receipts, not user-editable household location JSON.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.save_normalized_kitchen_layout_with_locations(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'save_normalized_kitchen_layout_with_locations';
  lid constant text := 'kitchen-layout:household';
  storage_types constant text[] := ARRAY['upper-cabinet','lower-cabinet','tall-cabinet','drawer','shelf','refrigerator','fruit-bowl','storage-object'];
  kitchen_actions constant text[] := ARRAY['save_normalized_kitchen_layout','save_normalized_kitchen_layout_with_locations'];
  prior public.inventory_operations%ROWTYPE;
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
  stored_layout jsonb;
  next_layout jsonb := p_payload->'next';
  candidates jsonb := p_payload->'autoLocations';
  created jsonb := '[]'::jsonb;
  deleted jsonb := '[]'::jsonb;
  records jsonb := jsonb_build_array(jsonb_build_object('id',lid,'kind','kitchen_layout'));
  seen_ids text[] := ARRAY[]::text[];
  seen_items text[] := ARRAY[]::text[];
  wall jsonb; item jsonb; old_item jsonb; candidate jsonb; provenance jsonb; receipt jsonb;
  location_id text; item_id text; base_name text; location_name text; wall_name text; item_name text;
  suffix integer; wi bigint; fi bigint; existing_prefix text;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL OR p_operation_id IS NULL THEN
    RAISE EXCEPTION 'Authentication and operation ID required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=p_household_id AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
  -- Same serialized household lock as pantry, stock and existing layout RPCs.
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household not found' USING ERRCODE='42501'; END IF;

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR NOT p_payload ?& ARRAY['expected','next','autoLocations']
    OR p_payload-ARRAY['expected','next','autoLocations']<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'expected') NOT IN ('object','null')
    OR jsonb_typeof(next_layout) IS DISTINCT FROM 'object'
    OR next_layout->>'id' IS DISTINCT FROM lid
    OR jsonb_typeof(next_layout->'walls') IS DISTINCT FROM 'array'
    OR jsonb_typeof(candidates) IS DISTINCT FROM 'array'
    OR octet_length(p_payload::text)>3145728
    OR jsonb_array_length(next_layout->'walls')>50
    OR jsonb_array_length(candidates)>10000 THEN
    RAISE EXCEPTION 'Invalid automatic kitchen save' USING ERRCODE='22023';
  END IF;

  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;
  SELECT data INTO stored_layout FROM public.household_items
    WHERE household_id=p_household_id AND id=lid AND kind='kitchen_layout' FOR UPDATE;
  IF coalesce(stored_layout,'null'::jsonb) IS DISTINCT FROM p_payload->'expected' THEN
    RAISE EXCEPTION 'Kitchen layout changed; reopen the editor' USING ERRCODE='PT409';
  END IF;

  FOR candidate IN SELECT value FROM jsonb_array_elements(candidates) LOOP
    IF jsonb_typeof(candidate) IS DISTINCT FROM 'object'
      OR NOT candidate ?& ARRAY['itemId','locationId']
      OR candidate-ARRAY['itemId','locationId']<>'{}'::jsonb
      OR jsonb_typeof(candidate->'itemId') IS DISTINCT FROM 'string'
      OR btrim(candidate->>'itemId')=''
      OR candidate->>'itemId'=ANY(seen_items)
      OR jsonb_typeof(candidate->'locationId') IS DISTINCT FROM 'string'
      OR candidate->>'locationId' !~ '^loc-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      OR candidate->>'locationId'=ANY(seen_ids)
      OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=p_household_id AND id=candidate->>'locationId')
      OR EXISTS(SELECT 1 FROM public.inventory_operations WHERE household_id=p_household_id
        AND request->>'action'=action_name AND coalesce(result->'createdLocations','[]') @>
          jsonb_build_array(jsonb_build_object('locationId',candidate->>'locationId'))) THEN
      RAISE EXCEPTION 'Invalid automatic location identity' USING ERRCODE='22023';
    END IF;
    seen_items:=array_append(seen_items,candidate->>'itemId');
    seen_ids:=array_append(seen_ids,candidate->>'locationId');
  END LOOP;

  -- Create precisely the new, unassigned storage objects, never existing
  -- unlinked objects. All subsequent errors roll back every inserted location.
  INSERT INTO public.household_storage_v2_transactions VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  FOR wall,wi IN SELECT value,ordinality-1 FROM jsonb_array_elements(next_layout->'walls') WITH ORDINALITY LOOP
    IF jsonb_typeof(wall) IS DISTINCT FROM 'object' OR jsonb_typeof(wall->'furniture') IS DISTINCT FROM 'array'
      OR jsonb_array_length(wall->'furniture')>200 THEN RAISE EXCEPTION 'Invalid kitchen wall' USING ERRCODE='22023'; END IF;
    FOR item,fi IN SELECT value,ordinality-1 FROM jsonb_array_elements(wall->'furniture') WITH ORDINALITY LOOP
      item_id:=item->>'id';
      IF item->'locationId'='null'::jsonb AND item->>'type'=ANY(storage_types)
        AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(stored_layout->'walls','[]')) AS old_wall
          CROSS JOIN LATERAL jsonb_array_elements(old_wall->'furniture') AS existing
          WHERE existing->>'id'=item_id) THEN
        SELECT value INTO candidate FROM jsonb_array_elements(candidates) WHERE value->>'itemId'=item_id;
        IF NOT FOUND OR created @> jsonb_build_array(jsonb_build_object('itemId',item_id)) THEN
          RAISE EXCEPTION 'Missing or duplicate automatic kitchen location' USING ERRCODE='22023';
        END IF;
        IF jsonb_typeof(wall->'name') IS DISTINCT FROM 'string' OR jsonb_typeof(item->'name') IS DISTINCT FROM 'string'
          OR nullif(public._pantry_location_trim(wall->>'name'),'') IS NULL OR nullif(public._pantry_location_trim(item->>'name'),'') IS NULL THEN
          RAISE EXCEPTION 'Invalid kitchen location name' USING ERRCODE='22023';
        END IF;
        location_id:=candidate->>'locationId';
        wall_name:=public._pantry_location_trim(wall->>'name');
        item_name:=public._pantry_location_trim(item->>'name');
        -- Match the display helper's repeated prefix handling.
        LOOP
          SELECT prefix INTO existing_prefix FROM unnest(ARRAY[wall_name||' – ',wall_name||' › ',wall_name||' - ']) prefix
            WHERE left(item_name,length(prefix))=prefix LIMIT 1;
          EXIT WHEN NOT FOUND;
          item_name:=public._pantry_location_trim(substr(item_name,length(existing_prefix)+1));
        END LOOP;
        base_name:=CASE WHEN item_name='' THEN wall_name ELSE wall_name||' – '||item_name END;
        location_name:=base_name; suffix:=2;
        WHILE lower(location_name)='gefrierschrank' OR EXISTS(
          SELECT 1 FROM public.household_items WHERE household_id=p_household_id AND kind='location'
            AND lower(public._pantry_location_trim(public._pantry_location_name(data,2)))=lower(location_name)
        ) LOOP
          location_name:=base_name||' ('||suffix::text||')'; suffix:=suffix+1;
        END LOOP;
        INSERT INTO public.household_items(household_id,id,kind,data,client)
          VALUES(p_household_id,location_id,'location',jsonb_build_object('id',location_id,'type','custom','customName',location_name),NULL);
        created:=created||jsonb_build_array(jsonb_build_object('locationId',location_id,'itemId',item_id,'name',location_name));
        records:=records||jsonb_build_array(jsonb_build_object('id',location_id,'kind','location'));
        next_layout:=jsonb_set(next_layout,ARRAY['walls',wi::text,'furniture',fi::text,'locationId'],to_jsonb(location_id));
      END IF;
    END LOOP;
  END LOOP;
  IF jsonb_array_length(created)<>jsonb_array_length(candidates) THEN
    RAISE EXCEPTION 'Unexpected automatic location candidate' USING ERRCODE='22023';
  END IF;
  -- Reuse the proven geometry, location, permission and compare-and-save
  -- validator. It owns its own transaction marker, so release ours first.
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  PERFORM public.save_normalized_kitchen_layout(p_household_id,gen_random_uuid(),
    jsonb_build_object('expected',p_payload->'expected','next',next_layout));
  INSERT INTO public.household_storage_v2_transactions VALUES(p_household_id,pg_current_xact_id());

  -- Cleanup only when the original object changes to a different assigned
  -- location. Unlink/remove leave the generated location available.
  FOR old_item IN SELECT existing FROM jsonb_array_elements(coalesce(stored_layout->'walls','[]')) old_wall
    CROSS JOIN LATERAL jsonb_array_elements(old_wall->'furniture') existing LOOP
    location_id:=old_item->>'locationId'; item_id:=old_item->>'id';
    IF location_id IS NULL THEN CONTINUE; END IF;
    SELECT existing INTO item FROM jsonb_array_elements(next_layout->'walls') next_wall
      CROSS JOIN LATERAL jsonb_array_elements(next_wall->'furniture') existing WHERE existing->>'id'=item_id;
    IF NOT FOUND OR item->>'locationId' IS NULL OR item->>'locationId'=location_id THEN CONTINUE; END IF;
    -- The durable creation receipt establishes provenance. Never infer it
    -- from a wall-prefixed name or accept a client-provided provenance flag.
    SELECT entry INTO provenance FROM public.inventory_operations o
      CROSS JOIN LATERAL jsonb_array_elements(coalesce(o.result->'createdLocations','[]')) entry
      WHERE o.household_id=p_household_id AND o.request->>'action'=action_name
        AND entry->>'locationId'=location_id AND entry->>'itemId'=item_id LIMIT 1;
    IF NOT FOUND THEN CONTINUE; END IF;
    location_name:=provenance->>'name';
    IF NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=p_household_id AND id=location_id
      AND kind='location' AND data=jsonb_build_object('id',location_id,'type','custom','customName',location_name))
      OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=p_household_id AND id<>location_id
        AND (position(location_id in data::text)>0 OR position(to_jsonb(location_name)::text in data::text)>0))
      OR EXISTS(SELECT 1 FROM public.inventory_operations o WHERE o.household_id=p_household_id
        AND NOT coalesce(o.request->>'action','')=ANY(kitchen_actions)
        AND (position(location_id in o.request::text)>0 OR position(location_id in o.result::text)>0
          OR position(to_jsonb(location_name)::text in o.request::text)>0 OR position(to_jsonb(location_name)::text in o.result::text)>0))
      OR EXISTS(SELECT 1 FROM public.inventory_operations o WHERE o.household_id=p_household_id
        AND o.request->>'action'=ANY(kitchen_actions)
        AND jsonb_path_exists(o.request,'$.payload.*.walls[*].furniture[*] ? (@.locationId == $loc && @.id != $item)',
          jsonb_build_object('loc',location_id,'item',item_id))) THEN
      CONTINUE;
    END IF;
    DELETE FROM public.household_items WHERE household_id=p_household_id AND id=location_id AND kind='location';
    IF FOUND THEN
      deleted:=deleted||jsonb_build_array(location_id);
      records:=records||jsonb_build_array(jsonb_build_object('id',location_id,'kind','location'));
    END IF;
  END LOOP;

  receipt:=jsonb_build_object('action',action_name,'replayed',false,'records',records,'used','[]'::jsonb,'missing','[]'::jsonb,
    'createdLocations',created,'deletedLocations',deleted);
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;
REVOKE ALL ON FUNCTION public.save_normalized_kitchen_layout_with_locations(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.save_normalized_kitchen_layout_with_locations(uuid,uuid,jsonb) TO authenticated;
COMMIT;
