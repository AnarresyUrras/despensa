-- Restore single-portion M/S adjustments on existing v2 freezer entries.
-- This does not cook a recipe or change pantry quantities. Installing it changes no rows.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.adjust_normalized_freezer_portion(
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
    OR jsonb_typeof(p_payload->'size') IS DISTINCT FROM 'string' OR size_code NOT IN ('M','S')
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
    changed := public._freezer_add_locations(meal,CASE WHEN size_code='M' THEN 1 ELSE 0 END,
      CASE WHEN size_code='S' THEN 1 ELSE 0 END);
    movement_item := changed;
  ELSE
    -- Keep the established preferred-freezer ordering. Never substitute the other size.
    deduction := public._freezer_consume_locations(p_household_id,meal,1,size_code);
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
      'Größe '||size_code));
  receipt := jsonb_build_object('action',action_name,'replayed',false,'mealId',meal_id,'size',size_code,'delta',delta,
    'records',jsonb_build_array(jsonb_build_object('id',meal_id,'kind','meal'),movement_record));
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.adjust_normalized_freezer_portion(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.adjust_normalized_freezer_portion(uuid,uuid,jsonb) TO authenticated;
COMMIT;
