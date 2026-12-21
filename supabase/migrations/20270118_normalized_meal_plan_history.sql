-- Restore the legacy 60-day cleanup for completed calendar plans only.
-- Installation changes no data. Movements and operation receipts stay intact.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.clear_normalized_meal_plan_history(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'clear_normalized_meal_plan_history';
  cutoff date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date-60;
  entries jsonb := p_payload->'entries';
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
  prior public.inventory_operations%ROWTYPE;
  plan jsonb;
  plan_date date;
  plan_id text;
  ids text[] := ARRAY[]::text[];
  records jsonb := '[]'::jsonb;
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

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR p_payload-'entries'<>'{}'::jsonb
    OR jsonb_typeof(entries) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid plan history cleanup' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(entries) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Invalid plan history batch size' USING ERRCODE='22023';
  END IF;

  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;

  FOR plan IN SELECT value FROM jsonb_array_elements(entries)
  LOOP
    plan_id := plan->>'id';
    IF jsonb_typeof(plan) IS DISTINCT FROM 'object'
      OR jsonb_typeof(plan->'id') IS DISTINCT FROM 'string' OR nullif(btrim(plan_id),'') IS NULL OR length(plan_id)>1024
      OR plan_id=ANY(ids) OR plan->'done' IS DISTINCT FROM 'true'::jsonb
      OR jsonb_typeof(plan->'date') IS DISTINCT FROM 'string' OR plan->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
      RAISE EXCEPTION 'Invalid completed plan snapshot' USING ERRCODE='22023';
    END IF;
    plan_date := (plan->>'date')::date;
    IF to_char(plan_date,'YYYY-MM-DD')<>plan->>'date' OR plan_date>=cutoff THEN
      RAISE EXCEPTION 'Plan is too recent to clean up' USING ERRCODE='PT409';
    END IF;
    ids := array_append(ids,plan_id);
    records := records||jsonb_build_array(jsonb_build_object('id',plan_id,'kind','plan'));
  END LOOP;

  INSERT INTO public.household_storage_v2_transactions VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  -- Missing or changed rows are superseded, not retried as stale deletes.
  DELETE FROM public.household_items i USING jsonb_array_elements(entries) e(plan)
    WHERE i.household_id=p_household_id AND i.kind='plan' AND i.id=e.plan->>'id' AND i.data=e.plan;
  receipt := jsonb_build_object('action',action_name,'replayed',false,'records',records);
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.clear_normalized_meal_plan_history(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.clear_normalized_meal_plan_history(uuid,uuid,jsonb) TO authenticated;
COMMIT;
