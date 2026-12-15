BEGIN;

SET LOCAL lock_timeout = '5s';

DO $test$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  create_op uuid := gen_random_uuid();
  adjust_op uuid := gen_random_uuid();
  invalid_op uuid := gen_random_uuid();
  actual jsonb;
  result jsonb;

  fixture jsonb := '{
    "id":"recipe03-stock",
    "name":"Fictional rice",
    "location":"Schrank 1",
    "unit":"Packungen",
    "closed":3,
    "opened":2,
    "min":0,
    "packSize":500,
    "packUnit":"g",
    "openedRemaining":650,
    "remainingEstimated":true
  }';

BEGIN
  SELECT id INTO STRICT actor
  FROM auth.users LIMIT 1;

  PERFORM set_config(
    'request.jwt.claim.sub',
    actor::text,
    true
  );

  INSERT INTO public.households(
    id, name, join_code, created_by
  )
  VALUES (
    hid,
    'RECIPE-03 disposable tests',
    upper(substr(replace(
      gen_random_uuid()::text, '-', ''
    ), 1, 10)),
    actor
  );

  INSERT INTO public.household_members(
    household_id, user_id, role
  )
  VALUES (hid, actor, 'owner');

  -- Reject invalid metadata during creation.

  BEGIN
    PERFORM public.create_stock(
      hid,
      invalid_op,
      jsonb_build_object(
        'stock',
        fixture || '{"packSize":-500}'::jsonb
      )
    );

    RAISE EXCEPTION
      'Invalid package metadata accepted';

  EXCEPTION
    WHEN invalid_parameter_value THEN NULL;
  END;

  IF EXISTS (
    SELECT 1 FROM public.inventory_operations
    WHERE household_id = hid
      AND operation_id = invalid_op
  ) THEN
    RAISE EXCEPTION
      'Invalid creation left an operation receipt';
  END IF;

  -- Create valid stock.

  PERFORM public.create_stock(
    hid,
    create_op,
    jsonb_build_object('stock', fixture)
  );

  SELECT data INTO STRICT actual
  FROM public.household_items
  WHERE household_id = hid
    AND id = 'recipe03-stock';

  IF actual IS DISTINCT FROM fixture THEN
    RAISE EXCEPTION 'Stock metadata not preserved';
  END IF;

  -- Creation replay must not duplicate stock.

  result := public.create_stock(
    hid,
    create_op,
    jsonb_build_object('stock', fixture)
  );

  IF result->'replayed'
     IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'Creation replay failed';
  END IF;

  -- Consuming a closed package preserves remainder.

  PERFORM public.adjust_inventory_quantity(
    hid,
    gen_random_uuid(),
    'recipe03-stock',
    'closed',
    -1
  );

  SELECT data INTO STRICT actual
  FROM public.household_items
  WHERE household_id = hid
    AND id = 'recipe03-stock';

  IF actual->'closed' IS DISTINCT FROM '2'::jsonb
     OR actual->'openedRemaining'
        IS DISTINCT FROM '650'::jsonb
     OR actual->'remainingEstimated'
        IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION
      'Closed consumption changed opened remainder';
  END IF;

  -- Consuming one opened package invalidates remainder.

  result := public.adjust_inventory_quantity(
    hid,
    adjust_op,
    'recipe03-stock',
    'opened',
    -1
  );

  SELECT data INTO STRICT actual
  FROM public.household_items
  WHERE household_id = hid
    AND id = 'recipe03-stock';

  IF actual->'opened' IS DISTINCT FROM '1'::jsonb
     OR actual->'openedRemaining'
        IS DISTINCT FROM 'null'::jsonb
     OR actual->'remainingEstimated'
        IS DISTINCT FROM 'false'::jsonb
     OR actual->'packSize'
        IS DISTINCT FROM '500'::jsonb THEN
    RAISE EXCEPTION
      'Opened consumption left invalid remainder';
  END IF;

  -- Replay must not consume another package.

  result := public.adjust_inventory_quantity(
    hid,
    adjust_op,
    'recipe03-stock',
    'opened',
    -1
  );

  IF result->'replayed'
     IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'Adjustment replay failed';
  END IF;

  SELECT data INTO STRICT actual
  FROM public.household_items
  WHERE household_id = hid
    AND id = 'recipe03-stock';

  IF actual->'opened' IS DISTINCT FROM '1'::jsonb THEN
    RAISE EXCEPTION 'Adjustment replay changed stock';
  END IF;

  -- Consume the final opened package.

  PERFORM public.adjust_inventory_quantity(
    hid,
    gen_random_uuid(),
    'recipe03-stock',
    'opened',
    -1
  );

  SELECT data INTO STRICT actual
  FROM public.household_items
  WHERE household_id = hid
    AND id = 'recipe03-stock';

  IF actual->'opened' IS DISTINCT FROM '0'::jsonb
     OR actual->'openedRemaining'
        IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION
      'Final opened package left invalid metadata';
  END IF;

  -- Reject consumption below zero.

  BEGIN
    PERFORM public.adjust_inventory_quantity(
      hid,
      gen_random_uuid(),
      'recipe03-stock',
      'opened',
      -1
    );

    RAISE EXCEPTION 'Negative stock accepted';

  EXCEPTION
    WHEN invalid_parameter_value THEN NULL;
  END;

  -- Reject access by a nonmember.

  PERFORM set_config(
    'request.jwt.claim.sub',
    gen_random_uuid()::text,
    true
  );

  BEGIN
    PERFORM public.adjust_inventory_quantity(
      hid,
      gen_random_uuid(),
      'recipe03-stock',
      'closed',
      -1
    );

    RAISE EXCEPTION 'Nonmember adjustment accepted';

  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
  END;

END;
$test$;

ROLLBACK;

SELECT
  'PASS: RECIPE-03 stock creation, consumption, replay and isolation'
  AS result;
