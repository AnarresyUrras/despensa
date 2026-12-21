-- Enable v2 automatic deductions without replaying plans already overdue.
-- Installing these functions changes no household data.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Capture a fixed rollout day in Berlin, not a moving current-day threshold.
DO $rollout$
BEGIN
  EXECUTE format($ddl$
    CREATE FUNCTION public.normalized_meal_plan_automatic_from()
    RETURNS date LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp
    AS $body$ SELECT %L::date $body$
  $ddl$, (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date);
END;
$rollout$;
REVOKE ALL ON FUNCTION public.normalized_meal_plan_automatic_from() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.normalized_meal_plan_automatic_from() TO authenticated;

CREATE FUNCTION public.complete_normalized_dated_meal_plan(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'complete_normalized_dated_meal_plan';
  plan_id text := p_payload->>'planId';
  expected jsonb := p_payload->'expected';
  current_plan jsonb;
  plan_date date;
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
  prior public.inventory_operations%ROWTYPE;
  outcome jsonb := '{"status":"superseded","meal_id":null,"movement_id":null,"shortfall":null}';
  records jsonb := jsonb_build_array(jsonb_build_object('id',plan_id,'kind','plan'));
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

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR p_payload-ARRAY['planId','expected']<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'planId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(expected) IS DISTINCT FROM 'object'
    OR nullif(btrim(plan_id),'') IS NULL OR length(plan_id)>1024
    OR expected->>'id' IS DISTINCT FROM plan_id OR expected->'done' IS DISTINCT FROM 'false'::jsonb
    OR jsonb_typeof(expected->'date') IS DISTINCT FROM 'string'
    OR expected->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    RAISE EXCEPTION 'Invalid due plan snapshot' USING ERRCODE='22023';
  END IF;
  plan_date := (expected->>'date')::date;
  IF to_char(plan_date,'YYYY-MM-DD')<>expected->>'date' THEN
    RAISE EXCEPTION 'Invalid plan date' USING ERRCODE='22023';
  END IF;

  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;

  SELECT data INTO current_plan FROM public.household_items
    WHERE household_id=p_household_id AND id=plan_id AND kind='plan' FOR UPDATE;
  INSERT INTO public.household_storage_v2_transactions VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  IF current_plan IS NOT DISTINCT FROM expected THEN
    IF plan_date<public.normalized_meal_plan_automatic_from() THEN
      outcome := jsonb_set(outcome,'{status}','"before_activation"');
    ELSIF plan_date>=(statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date THEN
      outcome := jsonb_set(outcome,'{status}','"not_due"');
    ELSE
      -- Reuse the legacy quantity, location ordering, missing-stock and movement rules atomically.
      outcome := public.complete_meal_plan(p_household_id,plan_id);
    END IF;
  END IF;
  IF outcome->>'meal_id' IS NOT NULL AND outcome->>'movement_id' IS NOT NULL THEN
    records := records||jsonb_build_array(jsonb_build_object('id',outcome->>'meal_id','kind','meal'),
      jsonb_build_object('id',outcome->>'movement_id','kind','log'));
  END IF;
  receipt := outcome||jsonb_build_object('action',action_name,'records',records,'replayed',false);
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_normalized_dated_meal_plan(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.complete_normalized_dated_meal_plan(uuid,uuid,jsonb) TO authenticated;
COMMIT;
