-- Edit the weekly cooking queue for already active v2 households only.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.set_normalized_cooking_slot(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'set_normalized_cooking_slot';
  slot_no integer;
  slot_id text;
  meal_id text := p_payload->>'mealId';
  current_slot jsonb;
  target_kind text;
  meal jsonb;
  saved jsonb;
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
    OR p_payload - ARRAY['slot','mealId','expected'] <> '{}'::jsonb
    OR jsonb_typeof(p_payload->'slot') IS DISTINCT FROM 'number'
    OR p_payload->>'slot' NOT IN ('1','2')
    OR coalesce(jsonb_typeof(p_payload->'mealId'),'') NOT IN ('string','null')
    OR coalesce(jsonb_typeof(p_payload->'expected'),'') NOT IN ('object','null')
    OR (meal_id IS NOT NULL AND nullif(btrim(meal_id),'') IS NULL)
    OR (meal_id IS NULL AND p_payload->'expected'='null'::jsonb) THEN
    RAISE EXCEPTION 'Invalid cooking slot request' USING ERRCODE='22023';
  END IF;
  slot_no := (p_payload->>'slot')::integer;
  slot_id := 'cook:' || slot_no;
  request_data := jsonb_build_object('action',action_name,'payload',p_payload);
  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result || '{"replayed":true}'::jsonb;
  END IF;

  SELECT kind,data INTO target_kind,current_slot FROM public.household_items
    WHERE household_id=p_household_id AND id=slot_id FOR UPDATE;
  IF (target_kind IS NOT NULL AND target_kind <> 'cook')
    OR coalesce(current_slot,'null'::jsonb) IS DISTINCT FROM p_payload->'expected' THEN
    RAISE EXCEPTION 'The cooking slot has changed; reload before editing' USING ERRCODE='PT409';
  END IF;
  IF meal_id IS NOT NULL THEN
    SELECT data INTO meal FROM public.household_items
      WHERE household_id=p_household_id AND kind='meal' AND id=meal_id FOR SHARE;
    IF NOT FOUND OR meal->>'freezerItemType'='ingredient'
      OR nullif(btrim(meal->>'name'),'') IS NULL THEN
      RAISE EXCEPTION 'Only an existing recipe in this household can be planned' USING ERRCODE='22023';
    END IF;
    saved := jsonb_build_object('id',slot_id,'slot',slot_no,'mealId',meal_id,
      'name',meal->>'name','instanceId',p_operation_id);
  END IF;

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  IF meal_id IS NULL THEN
    DELETE FROM public.household_items WHERE household_id=p_household_id AND id=slot_id AND kind='cook';
  ELSIF target_kind IS NULL THEN
    INSERT INTO public.household_items(household_id,id,kind,data,client)
      VALUES(p_household_id,slot_id,'cook',saved,NULL);
  ELSE
    UPDATE public.household_items SET data=saved,client=NULL
      WHERE household_id=p_household_id AND id=slot_id AND kind='cook';
  END IF;
  receipt := jsonb_build_object('action',action_name,'replayed',false,'slotId',slot_id,
    'mealId',meal_id,'instanceId',CASE WHEN meal_id IS NOT NULL THEN p_operation_id END,
    'records',jsonb_build_array(jsonb_build_object('id',slot_id,'kind','cook')));
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.set_normalized_cooking_slot(uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.set_normalized_cooking_slot(uuid,uuid,jsonb) TO authenticated;
COMMIT;
