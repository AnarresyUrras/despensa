-- BUG-01 (#10): confirm a purchase without a persisted derived requirement.
-- Requires the DB-03 inventory operation ledger and movement helper.
-- Additive migration. Existing RPCs remain unchanged.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.confirm_shopping_purchase(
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
  stock jsonb;
  expected jsonb;
  actual jsonb;
  completed jsonb;
  receipt jsonb;
  records jsonb;
  stock_id text;
  requirement_id text;
  completed_id text;
  check_id text;
  amount numeric;
  closed_count numeric;
  opened_count numeric;
  minimum_count numeric;
  max_safe constant numeric := 9007199254740991;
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
    RAISE EXCEPTION 'Invalid shopping purchase'
      USING ERRCODE = '22023';
  END IF;

  stock_id := p_payload->>'stockId';
  expected := p_payload->'expected';

  IF btrim(coalesce(stock_id, '')) = ''
     OR jsonb_typeof(expected) IS DISTINCT FROM 'object'
  THEN
    RAISE EXCEPTION 'Invalid shopping purchase payload'
      USING ERRCODE = '22023';
  END IF;

  amount := public._inventory_number(
    p_payload->'quantity', max_safe, false
  );

  IF amount <= 0 THEN
    RAISE EXCEPTION 'Purchase quantity must be positive'
      USING ERRCODE = '22023';
  END IF;

  requirement_id := 'auto:' || stock_id;
  completed_id := 'bought:' || p_operation_id::text;
  check_id := 'check:' || requirement_id;

  request_data := jsonb_build_object(
    'action', 'confirm_shopping_purchase',
    'payload', p_payload
  );

  -- One operation UUID identifies one immutable request.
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
  ON CONFLICT ON CONSTRAINT inventory_operations_pkey
  DO NOTHING;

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

  -- Use the same household lock as the existing inventory workflows.
  PERFORM 1
  FROM public.households h
  WHERE h.id = p_household_id
  FOR NO KEY UPDATE;

  SELECT i.data
  INTO stock
  FROM public.household_items i
  WHERE i.household_id = p_household_id
    AND i.id = stock_id
    AND i.kind = 'stock'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stock item not found'
      USING ERRCODE = 'P0002';
  END IF;

  closed_count := public._inventory_number(
    stock->'closed', max_safe, false
  );

  opened_count := public._inventory_number(
    stock->'opened', max_safe, false
  );

  minimum_count := public._inventory_number(
    coalesce(stock->'min', '0'::jsonb),
    max_safe,
    false
  );

  IF jsonb_typeof(stock->'unit') IS DISTINCT FROM 'string'
     OR btrim(coalesce(stock->>'unit', '')) = ''
  THEN
    RAISE EXCEPTION 'Invalid inventory unit'
      USING ERRCODE = '22023';
  END IF;

  actual := jsonb_build_object(
    'closed', closed_count,
    'opened', opened_count,
    'min', minimum_count,
    'unit', stock->>'unit'
  );

  -- Reject stale requests instead of adding stock twice.
  IF expected IS DISTINCT FROM actual THEN
    RAISE EXCEPTION 'Stock changed; review the shopping requirement'
      USING ERRCODE = '22023';
  END IF;

  IF closed_count + amount > max_safe THEN
    RAISE EXCEPTION 'Invalid stock total'
      USING ERRCODE = '22023';
  END IF;

  stock := jsonb_set(
    stock,
    '{closed}',
    to_jsonb(closed_count + amount)
  );

  UPDATE public.household_items i
  SET data = stock,
      client = NULL,
      updated_at = clock_timestamp()
  WHERE i.household_id = p_household_id
    AND i.id = stock_id;

  -- A completed purchase is a historical record, not a requirement.
  completed := jsonb_build_object(
    'id', completed_id,
    'name', stock->>'name',
    'stockId', stock_id,
    'requirementId', requirement_id,
    'qty', amount,
    'unit', stock->>'unit',
    'auto', true,
    'done', true,
    'purchasedAt', clock_timestamp()
  );

  INSERT INTO public.household_items(
    household_id, id, kind, data, client
  )
  VALUES (
    p_household_id,
    completed_id,
    'shopping',
    completed,
    NULL
  );

  records := jsonb_build_array(
    jsonb_build_object(
      'id', stock_id,
      'kind', 'stock'
    ),
    jsonb_build_object(
      'id', completed_id,
      'kind', 'shopping'
    ),
    public._inventory_workflow_movement(
      p_household_id,
      'workflow:' || p_operation_id::text || ':1',
      stock,
      'stock',
      amount,
      'in',
      'Eingekauft (Einkaufsliste)'
    )
  );

  -- A check is not a purchase and must not survive confirmation.
  DELETE FROM public.household_items i
  WHERE i.household_id = p_household_id
    AND i.id = check_id
    AND i.kind = 'shopping'
    AND i.data->>'checkedFor' = requirement_id;

  IF FOUND THEN
    records := records || jsonb_build_array(
      jsonb_build_object(
        'id', check_id,
        'kind', 'shopping'
      )
    );
  END IF;

  receipt := jsonb_build_object(
    'action', 'confirm_shopping_purchase',
    'records', records,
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
  public.confirm_shopping_purchase(uuid, uuid, jsonb)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.confirm_shopping_purchase(uuid, uuid, jsonb)
TO authenticated;

COMMIT;
