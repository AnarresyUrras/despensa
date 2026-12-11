-- BUG-01 (#10): run ONLY in the dedicated test project.
-- Fictional fixtures, simulated JWT identity and forced rollback.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION pg_temp.bug01_reject_movement()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.kind = 'log'
     AND NEW.household_id::text =
       current_setting('bug01.household', true)
     AND current_setting('bug01.reject_movement', true) = 'on'
  THEN
    RAISE EXCEPTION 'BUG01 injected movement failure';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER bug01_reject_movement
BEFORE INSERT ON public.household_items
FOR EACH ROW
EXECUTE FUNCTION pg_temp.bug01_reject_movement();

DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  second_op uuid := gen_random_uuid();
  fail_op uuid := gen_random_uuid();
  stock jsonb;
  receipt jsonb;
  request_data jsonb;
  current_request jsonb;
  actual jsonb;
  signature text :=
    'public.confirm_shopping_purchase(uuid,uuid,jsonb)';
BEGIN
  -- 1. Least privilege.
  IF has_function_privilege('anon', signature, 'EXECUTE')
     OR has_function_privilege(
       'service_role', signature, 'EXECUTE'
     )
     OR NOT has_function_privilege(
       'authenticated', signature, 'EXECUTE'
     )
  THEN
    RAISE EXCEPTION 'Unexpected RPC privileges';
  END IF;

  RAISE NOTICE 'PASS 01: RPC privileges';

  SELECT id INTO STRICT actor
  FROM auth.users
  LIMIT 1;

  PERFORM set_config(
    'request.jwt.claim.sub', actor::text, true
  );

  PERFORM set_config(
    'bug01.household', hid::text, true
  );

  PERFORM set_config(
    'bug01.reject_movement', 'off', true
  );

  INSERT INTO public.households(
    id, name, join_code, created_by
  )
  VALUES (
    hid,
    'BUG01 fictional purchase tests',
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
    actor
  );

  INSERT INTO public.household_members(
    household_id, user_id, role
  )
  VALUES (hid, actor, 'owner');

  stock := '{
    "id": "test-stock",
    "name": "Fictional beans",
    "closed": 1,
    "opened": 1,
    "min": 5,
    "unit": "Dosen",
    "location": "Schrank 1"
  }'::jsonb;

  INSERT INTO public.household_items(
    household_id, id, kind, data
  )
  VALUES
    (hid, 'test-stock', 'stock', stock),
    (
      hid,
      'check:auto:test-stock',
      'shopping',
      '{
        "id": "check:auto:test-stock",
        "checkedFor": "auto:test-stock",
        "name": "Fictional beans",
        "qty": 3,
        "auto": true,
        "done": false
      }'
    );

  request_data := '{
    "stockId": "test-stock",
    "quantity": 3,
    "expected": {
      "closed": 1,
      "opened": 1,
      "min": 5,
      "unit": "Dosen"
    }
  }'::jsonb;

  -- 2. Confirm without any persisted automatic requirement.
  IF EXISTS (
    SELECT 1
    FROM public.household_items
    WHERE household_id = hid
      AND id = 'auto:test-stock'
  ) THEN
    RAISE EXCEPTION 'Unexpected generated requirement';
  END IF;

  receipt := public.confirm_shopping_purchase(
    hid, op, request_data
  );

  IF receipt->>'action'
       IS DISTINCT FROM 'confirm_shopping_purchase'
     OR receipt->'replayed'
       IS DISTINCT FROM 'false'::jsonb
  THEN
    RAISE EXCEPTION 'Invalid purchase receipt';
  END IF;

  SELECT data INTO actual
  FROM public.household_items
  WHERE household_id = hid
    AND id = 'test-stock';

  IF actual->'closed' IS DISTINCT FROM '4'::jsonb
     OR actual->'opened' IS DISTINCT FROM '1'::jsonb
  THEN
    RAISE EXCEPTION 'Incorrect stock after purchase';
  END IF;

  RAISE NOTICE 'PASS 02: Purchase without generated row';

  -- 3. Completed history and movement created once.
  SELECT data INTO actual
  FROM public.household_items
  WHERE household_id = hid
    AND id = 'bought:' || op::text;

  IF actual->'done' IS DISTINCT FROM 'true'::jsonb
     OR actual->'qty' IS DISTINCT FROM '3'::jsonb
     OR actual->>'unit' IS DISTINCT FROM 'Dosen'
  THEN
    RAISE EXCEPTION 'Incorrect completed purchase';
  END IF;

  IF (
    SELECT count(*)
    FROM public.household_items
    WHERE household_id = hid AND kind = 'log'
  ) <> 1 THEN
    RAISE EXCEPTION 'Incorrect movement count';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.household_items
    WHERE household_id = hid
      AND id = 'check:auto:test-stock'
  ) THEN
    RAISE EXCEPTION 'Check survived purchase';
  END IF;

  RAISE NOTICE 'PASS 03: History, movement and check cleanup';

  -- 4. Lost response: replay the same immutable operation.
  receipt := public.confirm_shopping_purchase(
    hid, op, request_data
  );

  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'Idempotent replay failed';
  END IF;

  SELECT data INTO actual
  FROM public.household_items
  WHERE household_id = hid
    AND id = 'test-stock';

  IF actual->'closed' IS DISTINCT FROM '4'::jsonb THEN
    RAISE EXCEPTION 'Replay changed stock';
  END IF;

  IF (
    SELECT count(*)
    FROM public.household_items
    WHERE household_id = hid AND kind = 'log'
  ) <> 1 THEN
    RAISE EXCEPTION 'Replay duplicated movement';
  END IF;

  RAISE NOTICE 'PASS 04: Idempotent replay';

  -- 5. Another device submits a stale snapshot.
  BEGIN
    PERFORM public.confirm_shopping_purchase(
      hid, second_op, request_data
    );

    RAISE EXCEPTION 'Stale purchase accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  IF EXISTS (
    SELECT 1
    FROM public.inventory_operations
    WHERE household_id = hid
      AND operation_id = second_op
  ) THEN
    RAISE EXCEPTION 'Rejected operation persisted';
  END IF;

  RAISE NOTICE 'PASS 05: Stale stock rejected';

  -- 6. Reusing an operation ID with different input.
  BEGIN
    PERFORM public.confirm_shopping_purchase(
      hid,
      op,
      jsonb_set(request_data, '{quantity}', '4'::jsonb)
    );

    RAISE EXCEPTION 'Changed retry accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  RAISE NOTICE 'PASS 06: Changed retry rejected';

  current_request := jsonb_set(
    request_data,
    '{expected,closed}',
    '4'::jsonb
  );

  -- 7. Unit mismatch.
  BEGIN
    PERFORM public.confirm_shopping_purchase(
      hid,
      gen_random_uuid(),
      jsonb_set(
        current_request,
        '{expected,unit}',
        '"Packungen"'::jsonb
      )
    );

    RAISE EXCEPTION 'Incompatible unit accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  RAISE NOTICE 'PASS 07: Unit mismatch rejected';

  -- 8. Invalid quantities.
  BEGIN
    PERFORM public.confirm_shopping_purchase(
      hid,
      gen_random_uuid(),
      jsonb_set(current_request, '{quantity}', '0'::jsonb)
    );

    RAISE EXCEPTION 'Zero purchase accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  BEGIN
    PERFORM public.confirm_shopping_purchase(
      hid,
      gen_random_uuid(),
      jsonb_set(current_request, '{quantity}', '-1'::jsonb)
    );

    RAISE EXCEPTION 'Negative purchase accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  RAISE NOTICE 'PASS 08: Invalid quantities rejected';

  -- 9. A movement failure rolls back every related change.
  PERFORM set_config(
    'bug01.reject_movement', 'on', true
  );

  BEGIN
    PERFORM public.confirm_shopping_purchase(
      hid, fail_op, current_request
    );

    RAISE EXCEPTION 'Expected movement failure';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'BUG01 injected movement failure' THEN
      RAISE;
    END IF;
  END;

  PERFORM set_config(
    'bug01.reject_movement', 'off', true
  );

  SELECT data INTO actual
  FROM public.household_items
  WHERE household_id = hid
    AND id = 'test-stock';

  IF actual->'closed' IS DISTINCT FROM '4'::jsonb
     OR EXISTS (
       SELECT 1
       FROM public.household_items
       WHERE household_id = hid
         AND id = 'bought:' || fail_op::text
     )
     OR EXISTS (
       SELECT 1
       FROM public.inventory_operations
       WHERE household_id = hid
         AND operation_id = fail_op
     )
  THEN
    RAISE EXCEPTION 'Failed purchase was not rolled back';
  END IF;

  RAISE NOTICE 'PASS 09: Transaction rollback';

  -- 10. Membership is required, including for historical replays.
  PERFORM set_config(
    'request.jwt.claim.sub',
    gen_random_uuid()::text,
    true
  );

  BEGIN
    PERFORM public.confirm_shopping_purchase(
      hid, gen_random_uuid(), current_request
    );

    RAISE EXCEPTION 'Nonmember purchase accepted';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    PERFORM public.confirm_shopping_purchase(
      hid, op, request_data
    );

    RAISE EXCEPTION 'Nonmember replay accepted';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  RAISE NOTICE 'PASS 10: Household isolation';

  RAISE NOTICE 'BUG-01: ALL 10 SQL TEST GROUPS PASSED';
END;
$$;

ROLLBACK;

SELECT 'BUG-01: ALL 10 SQL TEST GROUPS PASSED; fixtures rolled back'
  AS result;
