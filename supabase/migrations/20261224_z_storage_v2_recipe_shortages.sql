-- BUG-143: explicitly copy physical recipe shortages into a v2 shopping list.
-- Only this specific manual row kind is writable here, not pantry or recipe data.
BEGIN;
CREATE FUNCTION public.add_normalized_recipe_shortages(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'add_normalized_recipe_shortages';
  prefix constant text := 'physical-manual:';
  entries jsonb := p_payload->'entries';
  entry jsonb;
  entry_id text;
  requested_name text;
  requested_unit text;
  entry_key jsonb;
  current_row jsonb;
  current_kind text;
  request_data jsonb;
  prior public.inventory_operations%ROWTYPE;
  records jsonb := '[]'::jsonb;
  receipt jsonb;
BEGIN
  IF actor IS NULL OR p_operation_id IS NULL THEN
    RAISE EXCEPTION 'Authentication and operation ID required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=p_household_id AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE = 'PT426'; END IF;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR p_payload-'entries'<>'{}'::jsonb
    OR jsonb_typeof(entries) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid recipe shortage update' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(entries) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Invalid shortage entry count' USING ERRCODE = '22023';
  END IF;
  request_data := jsonb_build_object('action',action_name,'payload',p_payload);
  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE = '22023';
    END IF;
    RETURN prior.result || '{"replayed":true}'::jsonb;
  END IF;

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  FOR entry IN SELECT value FROM jsonb_array_elements(entries) LOOP
    entry_id := entry->>'id';
    requested_name := entry->>'name';
    requested_unit := entry->>'unit';
    IF jsonb_typeof(entry) IS DISTINCT FROM 'object'
      OR entry - ARRAY['id','name','unit','qty','expected'] <> '{}'::jsonb
      OR jsonb_typeof(entry->'id') IS DISTINCT FROM 'string'
      OR NOT starts_with(entry_id,prefix) OR length(entry_id)>1024
      OR jsonb_typeof(entry->'name') IS DISTINCT FROM 'string'
      OR nullif(btrim(requested_name),'') IS NULL OR length(requested_name)>400
      OR jsonb_typeof(entry->'unit') IS DISTINCT FROM 'string' OR requested_unit NOT IN ('g','ml','Stk')
      OR NOT entry ? 'expected' OR jsonb_typeof(entry->'expected') NOT IN ('null','object')
      OR EXISTS(SELECT 1 FROM jsonb_array_elements(records) r WHERE r->>'id'=entry_id) THEN
      RAISE EXCEPTION 'Invalid manual recipe shortage entry' USING ERRCODE = '22023';
    END IF;
    entry_key := substr(entry_id,length(prefix)+1)::jsonb;
    IF jsonb_typeof(entry_key) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Invalid manual recipe shortage identity' USING ERRCODE = '22023';
    END IF;
    IF jsonb_array_length(entry_key)<>2 OR jsonb_typeof(entry_key->0) IS DISTINCT FROM 'string'
      OR entry_key->>0 IS DISTINCT FROM
        normalize(lower(btrim(regexp_replace(requested_name,'[[:space:]]+',' ','g'))),NFC)
      OR entry_key->>1 IS DISTINCT FROM requested_unit
      OR public._inventory_number(entry->'qty',9007199254740991,false)<=0 THEN
      RAISE EXCEPTION 'Invalid shortage identity or quantity' USING ERRCODE = '22023';
    END IF;

    SELECT data,kind INTO current_row,current_kind FROM public.household_items
      WHERE household_id=p_household_id AND id=entry_id FOR UPDATE;
    IF FOUND THEN
      IF current_kind<>'shopping' OR current_row IS DISTINCT FROM entry->'expected'
        OR current_row->'done' IS DISTINCT FROM 'false'::jsonb
        OR coalesce(current_row->'auto','false'::jsonb)<>'false'::jsonb
        OR current_row->>'stockId' IS NOT NULL OR current_row->>'productId' IS NOT NULL
        OR current_row->>'name' IS DISTINCT FROM requested_name
        OR current_row->>'unit' IS DISTINCT FROM requested_unit THEN
        RAISE EXCEPTION 'Shopping row changed; refresh the list' USING ERRCODE = 'PT409';
      END IF;
      UPDATE public.household_items SET data=jsonb_set(data,'{qty}',entry->'qty')
        WHERE household_id=p_household_id AND id=entry_id;
    ELSE
      IF entry->'expected' IS DISTINCT FROM 'null'::jsonb THEN
        RAISE EXCEPTION 'Shopping row changed; refresh the list' USING ERRCODE = 'PT409';
      END IF;
      INSERT INTO public.household_items(household_id,id,kind,data)
        VALUES(p_household_id,entry_id,'shopping',
          (entry-'expected') || '{"done":false}'::jsonb);
    END IF;
    records := records || jsonb_build_array(jsonb_build_object('id',entry_id,'kind','shopping'));
  END LOOP;

  receipt := jsonb_build_object('action',action_name,'replayed',false,'records',records);
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;
REVOKE ALL ON FUNCTION public.add_normalized_recipe_shortages(uuid,uuid,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.add_normalized_recipe_shortages(uuid,uuid,jsonb) TO authenticated;
COMMIT;
