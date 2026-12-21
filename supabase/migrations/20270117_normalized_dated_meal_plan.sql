-- Restore dated meal plan writes for active v2 households. Reservations do not consume stock.
-- Installing the function does not change any plan or apply overdue entries.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.set_normalized_dated_meal_plan(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'set_normalized_dated_meal_plan';
  day_text text := p_payload->>'date';
  day_value date;
  plan_id text := 'plan:'||day_text;
  meal_id text := p_payload->>'mealId';
  expected jsonb := p_payload->'expected';
  portions numeric;
  available numeric;
  reserved numeric;
  meal jsonb;
  next_plan jsonb;
  stored public.household_items%ROWTYPE;
  prior public.inventory_operations%ROWTYPE;
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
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
    OR NOT p_payload ?& ARRAY['date','mealId','portions','expected']
    OR p_payload-ARRAY['date','mealId','portions','expected']<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'date') IS DISTINCT FROM 'string' OR day_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    OR (expected<>'null'::jsonb AND (jsonb_typeof(expected) IS DISTINCT FROM 'object'
      OR expected->>'id' IS DISTINCT FROM plan_id OR expected->>'date' IS DISTINCT FROM day_text
      OR expected->'done' IS DISTINCT FROM 'false'::jsonb))
    OR (meal_id IS NULL AND (p_payload->'portions' IS DISTINCT FROM 'null'::jsonb OR expected='null'::jsonb))
    OR (meal_id IS NOT NULL AND (jsonb_typeof(p_payload->'mealId') IS DISTINCT FROM 'string'
      OR nullif(btrim(meal_id),'') IS NULL OR length(meal_id)>1024
      OR jsonb_typeof(p_payload->'portions') IS DISTINCT FROM 'number')) THEN
    RAISE EXCEPTION 'Invalid dated meal plan request' USING ERRCODE='22023';
  END IF;
  BEGIN
    day_value := day_text::date;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    RAISE EXCEPTION 'Invalid plan date' USING ERRCODE='22023';
  END;
  IF to_char(day_value,'YYYY-MM-DD')<>day_text THEN RAISE EXCEPTION 'Invalid plan date' USING ERRCODE='22023'; END IF;

  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;

  SELECT * INTO stored FROM public.household_items WHERE household_id=p_household_id AND id=plan_id FOR UPDATE;
  IF (stored.id IS NOT NULL AND stored.kind IS DISTINCT FROM 'plan')
    OR coalesce(stored.data,'null'::jsonb) IS DISTINCT FROM expected
    OR EXISTS (SELECT 1 FROM public.household_items WHERE household_id=p_household_id
      AND kind='plan' AND id<>plan_id AND data->>'date'=day_text) THEN
    RAISE EXCEPTION 'Plan changed; reopen the selected date' USING ERRCODE='PT409';
  END IF;
  IF meal_id IS NOT NULL THEN
    IF day_value<(statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date THEN
      RAISE EXCEPTION 'Past dates cannot be newly reserved' USING ERRCODE='PT409';
    END IF;
    portions := public._inventory_number(p_payload->'portions',9007199254740991,true);
    IF portions=0 THEN RAISE EXCEPTION 'A planned meal needs a positive quantity' USING ERRCODE='22023'; END IF;
    SELECT data INTO meal FROM public.household_items
      WHERE household_id=p_household_id AND kind='meal' AND id=meal_id FOR SHARE;
    IF NOT FOUND OR meal->>'freezerItemType'='ingredient' OR nullif(btrim(meal->>'name'),'') IS NULL THEN
      RAISE EXCEPTION 'Only an existing prepared dish can be reserved' USING ERRCODE='PT409';
    END IF;
    available := public._inventory_number(meal->'portions',9007199254740991,true);
    -- Serialize reservations with all v2 freezer writers. An edit releases only its own previous reservation.
    SELECT coalesce(sum(public._inventory_number(data->'portions',9007199254740991,true)),0)
      INTO reserved FROM public.household_items WHERE household_id=p_household_id
      AND kind='plan' AND id<>plan_id AND data->>'mealId'=meal_id AND data->'done' IS DISTINCT FROM 'true'::jsonb;
    IF portions>available-reserved THEN
      RAISE EXCEPTION 'Not enough unreserved portions' USING ERRCODE='PT409';
    END IF;
    next_plan := coalesce(stored.data,'{}'::jsonb)||jsonb_build_object(
      'id',plan_id,'date',day_text,'mealId',meal_id,'mealName',meal->>'name','portions',portions,
      'done',false,'reservationToken',p_operation_id);
  END IF;

  INSERT INTO public.household_storage_v2_transactions VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  IF meal_id IS NULL THEN
    DELETE FROM public.household_items WHERE household_id=p_household_id AND id=plan_id AND kind='plan';
  ELSIF stored.id IS NULL THEN
    INSERT INTO public.household_items(household_id,id,kind,data) VALUES(p_household_id,plan_id,'plan',next_plan);
  ELSE
    UPDATE public.household_items SET data=next_plan,client=NULL
      WHERE household_id=p_household_id AND id=plan_id AND kind='plan';
  END IF;

  receipt := jsonb_build_object('action',action_name,'replayed',false,'planId',plan_id,
    'mealId',meal_id,'portions',portions,'records',jsonb_build_array(jsonb_build_object('id',plan_id,'kind','plan')));
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.set_normalized_dated_meal_plan(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.set_normalized_dated_meal_plan(uuid,uuid,jsonb) TO authenticated;
COMMIT;
