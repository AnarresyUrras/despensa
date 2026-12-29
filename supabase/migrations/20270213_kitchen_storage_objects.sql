-- Allow named non-furniture storage objects without changing the layout schema or stock.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.save_kitchen_layout(p_household_id uuid, p_operation_id uuid, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  lid constant text := 'kitchen-layout:household';
  previous public.inventory_operations%ROWTYPE;
  request_data jsonb;
  expected_layout jsonb;
  next_layout jsonb;
  stored_layout jsonb;
  wall jsonb;
  item jsonb;
  other jsonb;
  wall_ids text[] := ARRAY[]::text[];
  furniture_ids text[] := ARRAY[]::text[];
  wall_width numeric;
  wall_height numeric;
  x numeric;
  y numeric;
  w numeric;
  h numeric;
  location_id text;
  receipt jsonb;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members m
    WHERE m.household_id = p_household_id AND m.user_id = actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501'; END IF;
  IF p_operation_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
     OR NOT (p_payload ?& ARRAY['expected','next']) OR p_payload - ARRAY['expected','next'] <> '{}'::jsonb THEN
    RAISE EXCEPTION 'Invalid kitchen save request' USING ERRCODE = '22023';
  END IF;
  expected_layout := p_payload->'expected';
  next_layout := p_payload->'next';
  IF jsonb_typeof(expected_layout) NOT IN ('object','null') OR jsonb_typeof(next_layout) IS DISTINCT FROM 'object'
     OR next_layout->>'id' IS DISTINCT FROM lid OR jsonb_typeof(next_layout->'walls') IS DISTINCT FROM 'array'
     OR octet_length(next_layout::text) > 1048576 THEN
    RAISE EXCEPTION 'Invalid kitchen layout' USING ERRCODE = '22023';
  END IF;

  request_data := jsonb_build_object('action','save_kitchen_layout','payload',p_payload);
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES (p_household_id,p_operation_id,actor,request_data)
    ON CONFLICT (household_id,operation_id) DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO STRICT previous FROM public.inventory_operations o
      WHERE o.household_id = p_household_id AND o.operation_id = p_operation_id;
    IF previous.actor_id <> actor OR previous.request IS DISTINCT FROM request_data THEN
      RAISE EXCEPTION 'Operation ID already used with different input' USING ERRCODE = '22023';
    END IF;
    IF previous.result IS NULL THEN RAISE EXCEPTION 'Operation result missing' USING ERRCODE = 'XX000'; END IF;
    RETURN previous.result || jsonb_build_object('replayed',true);
  END IF;

  PERFORM 1 FROM public.households h WHERE h.id = p_household_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household not found' USING ERRCODE = '42501'; END IF;
  SELECT i.data INTO stored_layout FROM public.household_items i
    WHERE i.household_id = p_household_id AND i.id = lid AND i.kind = 'kitchen_layout' FOR UPDATE;
  IF coalesce(stored_layout,'null'::jsonb) IS DISTINCT FROM expected_layout THEN
    RAISE EXCEPTION 'Kitchen layout changed; reopen the editor' USING ERRCODE = 'PT409';
  END IF;

  -- Validate all geometry at the trust boundary before changing a record.
  IF jsonb_array_length(next_layout->'walls') > 50 THEN
    RAISE EXCEPTION 'Too many kitchen walls' USING ERRCODE = '22023';
  END IF;
  FOR wall IN SELECT value FROM jsonb_array_elements(next_layout->'walls') LOOP
    IF jsonb_typeof(wall) IS DISTINCT FROM 'object' OR jsonb_typeof(wall->'id') IS DISTINCT FROM 'string'
       OR btrim(wall->>'id') = '' OR wall->>'id' = ANY(wall_ids)
       OR jsonb_typeof(wall->'name') IS DISTINCT FROM 'string' OR btrim(wall->>'name') = ''
       OR jsonb_typeof(wall->'width') IS DISTINCT FROM 'number' OR jsonb_typeof(wall->'height') IS DISTINCT FROM 'number'
       OR jsonb_typeof(wall->'furniture') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Invalid kitchen wall' USING ERRCODE = '22023';
    END IF;
    IF jsonb_array_length(wall->'furniture') > 200 THEN
      RAISE EXCEPTION 'Too many kitchen furniture elements' USING ERRCODE = '22023';
    END IF;
    wall_ids := array_append(wall_ids,wall->>'id');
    wall_width := (wall->>'width')::numeric;
    wall_height := (wall->>'height')::numeric;
    IF wall_width NOT BETWEEN 1 AND 100 OR wall_height NOT BETWEEN 1 AND 100
       OR trunc(wall_width) <> wall_width OR trunc(wall_height) <> wall_height THEN
      RAISE EXCEPTION 'Invalid kitchen wall dimensions' USING ERRCODE = '22023';
    END IF;
    FOR item IN SELECT value FROM jsonb_array_elements(wall->'furniture') LOOP
      IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR jsonb_typeof(item->'id') IS DISTINCT FROM 'string'
         OR btrim(item->>'id') = '' OR item->>'id' = ANY(furniture_ids)
         OR jsonb_typeof(item->'name') IS DISTINCT FROM 'string' OR btrim(item->>'name') = ''
         OR jsonb_typeof(item->'type') IS DISTINCT FROM 'string' OR item->>'type' NOT IN (
           'upper-cabinet','lower-cabinet','tall-cabinet','drawer','shelf','refrigerator','oven','sink','window','hood','countertop','fruit-bowl','storage-object')
         OR jsonb_typeof(item->'color') IS DISTINCT FROM 'string' OR item->>'color' !~ '^#[0-9A-Fa-f]{6}$'
         OR jsonb_typeof(item->'locationId') IS NULL OR jsonb_typeof(item->'locationId') NOT IN ('string','null')
         OR jsonb_typeof(item->'x') IS DISTINCT FROM 'number' OR jsonb_typeof(item->'y') IS DISTINCT FROM 'number'
         OR jsonb_typeof(item->'width') IS DISTINCT FROM 'number' OR jsonb_typeof(item->'height') IS DISTINCT FROM 'number' THEN
        RAISE EXCEPTION 'Invalid kitchen furniture' USING ERRCODE = '22023';
      END IF;
      furniture_ids := array_append(furniture_ids,item->>'id');
      x := (item->>'x')::numeric; y := (item->>'y')::numeric;
      w := (item->>'width')::numeric; h := (item->>'height')::numeric;
      IF x < 0 OR y < 0 OR w < 1 OR h < 1 OR x+w > wall_width OR y+h > wall_height
         OR trunc(x) <> x OR trunc(y) <> y OR trunc(w) <> w OR trunc(h) <> h THEN
        RAISE EXCEPTION 'Furniture is outside the kitchen wall' USING ERRCODE = '22023';
      END IF;
      location_id := item->>'locationId';
      IF location_id IS NOT NULL THEN
        IF btrim(location_id) = '' OR item->>'type' NOT IN ('upper-cabinet','lower-cabinet','tall-cabinet','drawer','shelf','refrigerator','fruit-bowl','storage-object') THEN
          RAISE EXCEPTION 'Invalid storage mapping' USING ERRCODE = '22023';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.household_items i WHERE i.household_id = p_household_id AND i.kind = 'cat' AND i.id = location_id)
           AND NOT EXISTS (
             SELECT 1 FROM jsonb_array_elements(coalesce(stored_layout->'walls','[]'::jsonb)) old_wall
             CROSS JOIN LATERAL jsonb_array_elements(old_wall->'furniture') old_item
             WHERE old_item->>'id' = item->>'id' AND old_item->>'locationId' = location_id
           ) THEN
          RAISE EXCEPTION 'Storage location no longer exists' USING ERRCODE = 'PT409';
        END IF;
      END IF;
    END LOOP;
    -- All numeric values were checked above. Touching edges are allowed.
    FOR item IN SELECT value FROM jsonb_array_elements(wall->'furniture') LOOP
      FOR other IN SELECT value FROM jsonb_array_elements(wall->'furniture') WHERE value->>'id' > item->>'id' LOOP
        IF (item->>'x')::numeric < (other->>'x')::numeric + (other->>'width')::numeric
           AND (other->>'x')::numeric < (item->>'x')::numeric + (item->>'width')::numeric
           AND (item->>'y')::numeric < (other->>'y')::numeric + (other->>'height')::numeric
           AND (other->>'y')::numeric < (item->>'y')::numeric + (item->>'height')::numeric THEN
          RAISE EXCEPTION 'Kitchen furniture overlaps' USING ERRCODE = '22023';
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;

  -- This RPC can write exactly one layout record, never an inventory record.
  IF stored_layout IS NULL THEN
    INSERT INTO public.household_items(household_id,id,kind,data,client)
      VALUES(p_household_id,lid,'kitchen_layout',next_layout,NULL);
  ELSE
    UPDATE public.household_items SET data = next_layout, client = NULL
      WHERE household_id = p_household_id AND id = lid AND kind = 'kitchen_layout';
  END IF;
  receipt := jsonb_build_object('action','save_kitchen_layout','replayed',false,
    'records',jsonb_build_array(jsonb_build_object('id',lid,'kind','kitchen_layout')),
    'used','[]'::jsonb,'missing','[]'::jsonb);
  UPDATE public.inventory_operations SET result = receipt
    WHERE household_id = p_household_id AND operation_id = p_operation_id;
  RETURN receipt;
END;
$$;
REVOKE ALL ON FUNCTION public.save_kitchen_layout(uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_kitchen_layout(uuid,uuid,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.save_normalized_kitchen_layout(p_household_id uuid, p_operation_id uuid, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  lid constant text := 'kitchen-layout:household';
  previous public.inventory_operations%ROWTYPE;
  request_data jsonb;
  expected_layout jsonb;
  next_layout jsonb;
  stored_layout jsonb;
  wall jsonb;
  item jsonb;
  other jsonb;
  wall_ids text[] := ARRAY[]::text[];
  furniture_ids text[] := ARRAY[]::text[];
  wall_width numeric;
  wall_height numeric;
  x numeric;
  y numeric;
  w numeric;
  h numeric;
  location_id text;
  receipt jsonb;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members m
    WHERE m.household_id = p_household_id AND m.user_id = actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=p_household_id AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household not found' USING ERRCODE='42501'; END IF;
  IF p_operation_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
     OR NOT (p_payload ?& ARRAY['expected','next']) OR p_payload - ARRAY['expected','next'] <> '{}'::jsonb THEN
    RAISE EXCEPTION 'Invalid kitchen save request' USING ERRCODE = '22023';
  END IF;
  expected_layout := p_payload->'expected';
  next_layout := p_payload->'next';
  IF jsonb_typeof(expected_layout) NOT IN ('object','null') OR jsonb_typeof(next_layout) IS DISTINCT FROM 'object'
     OR next_layout->>'id' IS DISTINCT FROM lid OR jsonb_typeof(next_layout->'walls') IS DISTINCT FROM 'array'
     OR octet_length(next_layout::text) > 1048576 THEN
    RAISE EXCEPTION 'Invalid kitchen layout' USING ERRCODE = '22023';
  END IF;

  request_data := jsonb_build_object('action','save_normalized_kitchen_layout','payload',p_payload);
  SELECT * INTO previous FROM public.inventory_operations o
    WHERE o.household_id=p_household_id AND o.operation_id=p_operation_id;
  IF FOUND THEN
    IF previous.actor_id <> actor OR previous.request IS DISTINCT FROM request_data THEN
      RAISE EXCEPTION 'Operation ID already used with different input' USING ERRCODE = '22023';
    END IF;
    IF previous.result IS NULL THEN RAISE EXCEPTION 'Operation result missing' USING ERRCODE = 'XX000'; END IF;
    RETURN previous.result || jsonb_build_object('replayed',true);
  END IF;

  SELECT i.data INTO stored_layout FROM public.household_items i
    WHERE i.household_id = p_household_id AND i.id = lid AND i.kind = 'kitchen_layout' FOR UPDATE;
  IF coalesce(stored_layout,'null'::jsonb) IS DISTINCT FROM expected_layout THEN
    RAISE EXCEPTION 'Kitchen layout changed; reopen the editor' USING ERRCODE = 'PT409';
  END IF;

  -- Validate all geometry at the trust boundary before changing a record.
  IF jsonb_array_length(next_layout->'walls') > 50 THEN
    RAISE EXCEPTION 'Too many kitchen walls' USING ERRCODE = '22023';
  END IF;
  FOR wall IN SELECT value FROM jsonb_array_elements(next_layout->'walls') LOOP
    IF jsonb_typeof(wall) IS DISTINCT FROM 'object' OR jsonb_typeof(wall->'id') IS DISTINCT FROM 'string'
       OR btrim(wall->>'id') = '' OR wall->>'id' = ANY(wall_ids)
       OR jsonb_typeof(wall->'name') IS DISTINCT FROM 'string' OR btrim(wall->>'name') = ''
       OR jsonb_typeof(wall->'width') IS DISTINCT FROM 'number' OR jsonb_typeof(wall->'height') IS DISTINCT FROM 'number'
       OR jsonb_typeof(wall->'furniture') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Invalid kitchen wall' USING ERRCODE = '22023';
    END IF;
    IF jsonb_array_length(wall->'furniture') > 200 THEN
      RAISE EXCEPTION 'Too many kitchen furniture elements' USING ERRCODE = '22023';
    END IF;
    wall_ids := array_append(wall_ids,wall->>'id');
    wall_width := (wall->>'width')::numeric;
    wall_height := (wall->>'height')::numeric;
    IF wall_width NOT BETWEEN 1 AND 100 OR wall_height NOT BETWEEN 1 AND 100
       OR trunc(wall_width) <> wall_width OR trunc(wall_height) <> wall_height THEN
      RAISE EXCEPTION 'Invalid kitchen wall dimensions' USING ERRCODE = '22023';
    END IF;
    FOR item IN SELECT value FROM jsonb_array_elements(wall->'furniture') LOOP
      IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR jsonb_typeof(item->'id') IS DISTINCT FROM 'string'
         OR btrim(item->>'id') = '' OR item->>'id' = ANY(furniture_ids)
         OR jsonb_typeof(item->'name') IS DISTINCT FROM 'string' OR btrim(item->>'name') = ''
         OR jsonb_typeof(item->'type') IS DISTINCT FROM 'string' OR item->>'type' NOT IN (
           'upper-cabinet','lower-cabinet','tall-cabinet','drawer','shelf','refrigerator','oven','sink','window','hood','countertop','fruit-bowl','storage-object')
         OR jsonb_typeof(item->'color') IS DISTINCT FROM 'string' OR item->>'color' !~ '^#[0-9A-Fa-f]{6}$'
         OR jsonb_typeof(item->'locationId') IS NULL OR jsonb_typeof(item->'locationId') NOT IN ('string','null')
         OR jsonb_typeof(item->'x') IS DISTINCT FROM 'number' OR jsonb_typeof(item->'y') IS DISTINCT FROM 'number'
         OR jsonb_typeof(item->'width') IS DISTINCT FROM 'number' OR jsonb_typeof(item->'height') IS DISTINCT FROM 'number' THEN
        RAISE EXCEPTION 'Invalid kitchen furniture' USING ERRCODE = '22023';
      END IF;
      furniture_ids := array_append(furniture_ids,item->>'id');
      x := (item->>'x')::numeric; y := (item->>'y')::numeric;
      w := (item->>'width')::numeric; h := (item->>'height')::numeric;
      IF x < 0 OR y < 0 OR w < 1 OR h < 1 OR x+w > wall_width OR y+h > wall_height
         OR trunc(x) <> x OR trunc(y) <> y OR trunc(w) <> w OR trunc(h) <> h THEN
        RAISE EXCEPTION 'Furniture is outside the kitchen wall' USING ERRCODE = '22023';
      END IF;
      location_id := item->>'locationId';
      IF location_id IS NOT NULL THEN
        IF btrim(location_id) = '' OR item->>'type' NOT IN ('upper-cabinet','lower-cabinet','tall-cabinet','drawer','shelf','refrigerator','fruit-bowl','storage-object') THEN
          RAISE EXCEPTION 'Invalid storage mapping' USING ERRCODE = '22023';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.household_items i WHERE i.household_id = p_household_id AND i.kind = 'location' AND i.id = location_id
            AND lower(public._pantry_location_trim(public._pantry_location_name(i.data,2))) IS DISTINCT FROM 'gefrierschrank') THEN
          RAISE EXCEPTION 'Storage location no longer exists' USING ERRCODE = 'PT409';
        END IF;
      END IF;
    END LOOP;
    -- All numeric values were checked above. Touching edges are allowed.
    FOR item IN SELECT value FROM jsonb_array_elements(wall->'furniture') LOOP
      FOR other IN SELECT value FROM jsonb_array_elements(wall->'furniture') WHERE value->>'id' > item->>'id' LOOP
        IF (item->>'x')::numeric < (other->>'x')::numeric + (other->>'width')::numeric
           AND (other->>'x')::numeric < (item->>'x')::numeric + (item->>'width')::numeric
           AND (item->>'y')::numeric < (other->>'y')::numeric + (other->>'height')::numeric
           AND (other->>'y')::numeric < (item->>'y')::numeric + (item->>'height')::numeric THEN
          RAISE EXCEPTION 'Kitchen furniture overlaps' USING ERRCODE = '22023';
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;

  -- This RPC can write exactly one layout record, never an inventory record.
  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  IF stored_layout IS NULL THEN
    INSERT INTO public.household_items(household_id,id,kind,data,client)
      VALUES(p_household_id,lid,'kitchen_layout',next_layout,NULL);
  ELSE
    UPDATE public.household_items SET data = next_layout, client = NULL
      WHERE household_id = p_household_id AND id = lid AND kind = 'kitchen_layout';
  END IF;
  receipt := jsonb_build_object('action','save_normalized_kitchen_layout','replayed',false,
    'records',jsonb_build_array(jsonb_build_object('id',lid,'kind','kitchen_layout')),
    'used','[]'::jsonb,'missing','[]'::jsonb);
  UPDATE public.inventory_operations SET result = receipt
    WHERE household_id = p_household_id AND operation_id = p_operation_id;
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;
REVOKE ALL ON FUNCTION public.save_normalized_kitchen_layout(uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_normalized_kitchen_layout(uuid,uuid,jsonb) TO authenticated;
COMMIT;
