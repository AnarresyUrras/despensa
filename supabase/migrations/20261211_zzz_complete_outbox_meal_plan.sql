-- DB-02 (#7): durable automatic meal plan completion.
-- Reuse the atomic DB-03 implementation and retain a UUID ledger
-- independently of the lifetime of the plan record.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.complete_outbox_meal_plan(
  p_household_id uuid,
  p_operation_id uuid,
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  actor uuid := auth.uid();
  request_data jsonb;
  previous public.inventory_operations%ROWTYPE;
  plan_id text;
  expected_plan jsonb;
  current_plan jsonb;
  completion_result jsonb;
  affected_records jsonb;
  receipt jsonb;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required'
      USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM public.household_members m
  WHERE m.household_id = p_household_id
    AND m.user_id = actor
  FOR KEY SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Household membership required'
      USING ERRCODE = '42501';
  END IF;

  IF p_operation_id IS NULL
     OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
  THEN
    RAISE EXCEPTION 'Invalid plan operation'
      USING ERRCODE = '22023';
  END IF;

  IF p_payload - ARRAY['planId', 'expected'] <> '{}'::jsonb
     OR jsonb_typeof(p_payload->'planId')
        IS DISTINCT FROM 'string'
     OR jsonb_typeof(p_payload->'expected')
        IS DISTINCT FROM 'object'
  THEN
    RAISE EXCEPTION 'Invalid plan payload'
      USING ERRCODE = '22023';
  END IF;

  plan_id := p_payload->>'planId';
  expected_plan := p_payload->'expected';

  IF btrim(plan_id) = ''
     OR expected_plan->>'id' IS DISTINCT FROM plan_id
     OR expected_plan->'done' IS DISTINCT FROM 'false'::jsonb
  THEN
    RAISE EXCEPTION 'Invalid expected plan'
      USING ERRCODE = '22023';
  END IF;

  request_data := jsonb_build_object(
    'action', 'complete_outbox_meal_plan',
    'payload', p_payload
  );

  INSERT INTO public.inventory_operations(
    household_id,
    operation_id,
    actor_id,
    request
  )
  VALUES (
    p_household_id,
    p_operation_id,
    actor,
    request_data
  )
  ON CONFLICT (household_id, operation_id) DO NOTHING;

  IF NOT FOUND THEN
    SELECT *
    INTO STRICT previous
    FROM public.inventory_operations o
    WHERE o.household_id = p_household_id
      AND o.operation_id = p_operation_id;

    IF previous.actor_id <> actor
       OR previous.request IS DISTINCT FROM request_data
    THEN
      RAISE EXCEPTION 'Operation ID already used with different input'
        USING ERRCODE = '22023';
    END IF;

    IF previous.result IS NULL THEN
      RAISE EXCEPTION 'Operation result missing'
        USING ERRCODE = 'XX000';
    END IF;

    RETURN previous.result ||
      jsonb_build_object('replayed', true);
  END IF;

  -- Serialize with the other household workflows.
  PERFORM 1
  FROM public.households h
  WHERE h.id = p_household_id
  FOR NO KEY UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Household not found'
      USING ERRCODE = '42501';
  END IF;

  SELECT i.data
  INTO current_plan
  FROM public.household_items i
  WHERE i.household_id = p_household_id
    AND i.id = plan_id
    AND i.kind = 'plan'
  FOR UPDATE NOWAIT;

  IF NOT FOUND OR current_plan IS DISTINCT FROM expected_plan THEN
    -- Automatic work is derived from the current plan.
    -- A changed or removed plan supersedes this intention.
    completion_result := jsonb_build_object(
      'status', 'superseded',
      'meal_id', NULL,
      'movement_id', NULL,
      'shortfall', NULL
    );
  ELSE
    -- This function runs inside the same transaction.
    completion_result := public.complete_meal_plan(
      p_household_id,
      plan_id
    );
  END IF;

  affected_records := jsonb_build_array(
    jsonb_build_object(
      'id', plan_id,
      'kind', 'plan'
    )
  );

  IF completion_result->>'meal_id' IS NOT NULL THEN
    affected_records := affected_records || jsonb_build_array(
      jsonb_build_object(
        'id', completion_result->>'meal_id',
        'kind', 'meal'
      )
    );
  END IF;

  IF completion_result->>'movement_id' IS NOT NULL THEN
    affected_records := affected_records || jsonb_build_array(
      jsonb_build_object(
        'id', completion_result->>'movement_id',
        'kind', 'log'
      )
    );
  END IF;

  receipt := completion_result || jsonb_build_object(
    'action', 'complete_outbox_meal_plan',
    'records', affected_records,
    'used', '[]'::jsonb,
    'missing', '[]'::jsonb,
    'replayed', false
  );

  UPDATE public.inventory_operations o
  SET result = receipt
  WHERE o.household_id = p_household_id
    AND o.operation_id = p_operation_id;

  RETURN receipt;
END;
$function$;

REVOKE ALL ON FUNCTION
  public.complete_outbox_meal_plan(uuid, uuid, jsonb)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.complete_outbox_meal_plan(uuid, uuid, jsonb)
TO authenticated;

COMMIT;
