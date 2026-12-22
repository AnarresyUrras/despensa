-- Persist the freezer plan in v2 without permitting inventory writes or orphaning occupied boxes.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.mutate_normalized_freezer_layout(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'mutate_normalized_freezer_layout';
  lid text := p_payload->>'id';
  old_layout jsonb;
  next_layout jsonb := p_payload->'next';
  expected jsonb := p_payload->'expectedLayouts';
  current_layouts jsonb;
  changed jsonb;
  receipt jsonb;
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
  prior public.inventory_operations%ROWTYPE;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL OR p_operation_id IS NULL THEN
    RAISE EXCEPTION 'Household membership and operation ID required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=p_household_id AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household not found' USING ERRCODE='42501'; END IF;

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR NOT p_payload ?& ARRAY['id','expectedLayouts','next']
    OR p_payload-ARRAY['id','expectedLayouts','next']<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'id') IS DISTINCT FROM 'string'
    OR lid NOT LIKE 'freezer-layout:%' OR length(lid) NOT BETWEEN 16 AND 1024
    OR jsonb_typeof(expected) IS DISTINCT FROM 'array' OR jsonb_array_length(expected)>100
    OR jsonb_typeof(next_layout) NOT IN ('object','null') OR octet_length(p_payload::text)>1048576 THEN
    RAISE EXCEPTION 'Invalid freezer layout request' USING ERRCODE='22023';
  END IF;
  SELECT * INTO prior FROM public.inventory_operations WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation ID already in use' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;
  SELECT coalesce(jsonb_agg(data ORDER BY id COLLATE "C"),'[]'::jsonb) INTO current_layouts
    FROM public.household_items WHERE household_id=p_household_id AND kind='freezer_layout';
  IF current_layouts IS DISTINCT FROM (SELECT coalesce(jsonb_agg(v ORDER BY (v->>'id') COLLATE "C"),'[]'::jsonb)
      FROM jsonb_array_elements(expected) v) THEN
    RAISE EXCEPTION 'Freezer plan changed; reopen the editor' USING ERRCODE='PT409';
  END IF;
  SELECT data INTO old_layout FROM public.household_items WHERE household_id=p_household_id AND kind='freezer_layout' AND id=lid FOR UPDATE;
  IF next_layout='null'::jsonb AND old_layout IS NULL THEN
    RAISE EXCEPTION 'Freezer no longer exists' USING ERRCODE='PT409';
  END IF;
  IF next_layout<>'null'::jsonb THEN
    IF next_layout->>'id' IS DISTINCT FROM lid OR jsonb_typeof(next_layout->'name') IS DISTINCT FROM 'string'
      OR nullif(btrim(next_layout->>'name'),'') IS NULL OR length(next_layout->>'name')>300 THEN
      RAISE EXCEPTION 'Invalid freezer layout' USING ERRCODE='22023';
    END IF;
    IF EXISTS (SELECT 1 FROM public.household_items WHERE household_id=p_household_id AND kind='freezer_layout' AND id<>lid
        AND lower(btrim(data->>'name'))=lower(btrim(next_layout->>'name'))) THEN
      RAISE EXCEPTION 'Duplicate freezer name' USING ERRCODE='PT409';
    END IF;
  END IF;
  -- Assigned compartments are protected by existing inventory triggers. A
  -- name-only allocation has no box ID to protect, so check that separately.
  IF old_layout IS NOT NULL AND old_layout->>'name' IS DISTINCT FROM next_layout->>'name' AND EXISTS (
    SELECT 1 FROM public.household_items m
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN m.kind='meal' AND jsonb_typeof(m.data->'portions')='number'
        THEN public._freezer_read_locations(m.data) ELSE '[]'::jsonb END) AS l(entry)
    WHERE m.household_id=p_household_id AND m.kind='meal'
      AND l.entry->>'location'=old_layout->>'name'
      AND coalesce(l.entry->>'box','') NOT LIKE 'freezer-box:%'
  ) THEN
    RAISE EXCEPTION 'Move unassigned portions before removing or renaming their freezer' USING ERRCODE='PT409';
  END IF;

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  WITH switched AS (
    UPDATE public.household_items i SET data=i.data
      || CASE WHEN next_layout->'preferred'='true'::jsonb AND i.data->'preferred'='true'::jsonb
         THEN '{"preferred":false}'::jsonb ELSE '{}'::jsonb END
      || CASE WHEN next_layout->'initialFreezing'='true'::jsonb AND i.data->'initialFreezing'='true'::jsonb
         THEN '{"initialFreezing":false}'::jsonb ELSE '{}'::jsonb END,
      client=NULL
    WHERE i.household_id=p_household_id AND i.kind='freezer_layout' AND i.id<>lid
      AND ((next_layout->'preferred'='true'::jsonb AND i.data->'preferred'='true'::jsonb)
        OR (next_layout->'initialFreezing'='true'::jsonb AND i.data->'initialFreezing'='true'::jsonb))
    RETURNING i.id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'kind','freezer_layout') ORDER BY id),'[]'::jsonb)
    INTO changed FROM switched;
  IF next_layout='null'::jsonb THEN
    DELETE FROM public.household_items WHERE household_id=p_household_id AND kind='freezer_layout' AND id=lid;
  ELSIF old_layout IS NULL THEN
    INSERT INTO public.household_items(household_id,id,kind,data,client)
      VALUES(p_household_id,lid,'freezer_layout',next_layout,NULL);
  ELSE
    UPDATE public.household_items SET data=next_layout,client=NULL
      WHERE household_id=p_household_id AND kind='freezer_layout' AND id=lid;
  END IF;
  receipt := jsonb_build_object('action',action_name,'replayed',false,'layoutId',lid,'deleted',next_layout='null'::jsonb,
    'records',changed||jsonb_build_array(jsonb_build_object('id',lid,'kind','freezer_layout')),
    'used','[]'::jsonb,'missing','[]'::jsonb);
  UPDATE public.inventory_operations SET result=receipt
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.mutate_normalized_freezer_layout(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.mutate_normalized_freezer_layout(uuid,uuid,jsonb) TO authenticated;
COMMIT;
