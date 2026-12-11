-- DB-02 (#7): dedicated test project only.
-- All fictional test data is rolled back.

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  stale_op uuid := gen_random_uuid();

  plan_date date :=
    (clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date - 1;

  plan_id text := 'plan:' || plan_date::text;

  original_plan jsonb;
  modified_plan jsonb;
  payload jsonb;
  receipt jsonb;
  actual jsonb;

  signature text :=
    'public.complete_outbox_meal_plan(uuid,uuid,jsonb)';
BEGIN
  IF has_function_privilege('anon', signature, 'EXECUTE')
     OR has_function_privilege('service_role', signature, 'EXECUTE')
     OR NOT has_function_privilege(
       'authenticated', signature, 'EXECUTE'
     )
  THEN
    RAISE EXCEPTION 'Unexpected plan RPC permissions';
  END IF;

  RAISE NOTICE 'PASS 01: Least privilege';

  SELECT id INTO STRICT actor
  FROM auth.users
  ORDER BY id
  LIMIT 1;

  PERFORM set_config(
    'request.jwt.claim.sub',
    actor::text,
    true
  );

  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', actor)::text,
    true
  );

  INSERT INTO public.households(
    id, name, join_code, created_by
  )
  VALUES (
    hid,
    'DB02 fictional plan tests',
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
    actor
  );

  INSERT INTO public.household_members(
    household_id, user_id, role
  )
  VALUES (hid, actor, 'owner');

  original_plan := jsonb_build_object(
    'id', plan_id,
    'date', plan_date::text,
    'mealId', 'fictional-meal',
    'mealName', 'Fictional meal',
    'portions', 2,
    'done', false
  );

  INSERT INTO public.household_items(
    household_id, id, kind, data
  )
  VALUES
    (
      hid,
      'fictional-meal',
      'meal',
      '{
        "id":"fictional-meal",
        "name":"Fictional meal",
        "portions":5,
        "small":1,
        "ingredients":[]
      }'
    ),
    (
      hid,
      plan_id,
      'plan',
      original_plan
    );

  payload := jsonb_build_object(
    'planId', plan_id,
    'expected', original_plan
  );

  receipt := public.complete_outbox_meal_plan(
    hid, op, payload
  );

  IF receipt->>'status' IS DISTINCT FROM 'completed'
     OR receipt->'replayed' IS DISTINCT FROM 'false'::jsonb
     OR receipt->'shortfall' IS DISTINCT FROM '0'::jsonb
  THEN
    RAISE EXCEPTION 'Unexpected completion receipt';
  END IF;

  SELECT data INTO STRICT actual
  FROM public.household_items
  WHERE household_id = hid AND id = 'fictional-meal';

  IF actual->'portions' IS DISTINCT FROM '3'::jsonb THEN
    RAISE EXCEPTION 'Incorrect inventory quantity';
  END IF;

  RAISE NOTICE 'PASS 02: Atomic plan completion';

  receipt := public.complete_outbox_meal_plan(
    hid, op, payload
  );

  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb
     OR (
       SELECT count(*)
       FROM public.household_items
       WHERE household_id = hid AND kind = 'log'
     ) <> 1
  THEN
    RAISE EXCEPTION 'Duplicate execution';
  END IF;

  RAISE NOTICE 'PASS 03: Duplicate delivery';

  -- A second automatic intention must not repeat
  -- a plan that another worker already completed.
  receipt := public.complete_outbox_meal_plan(
    hid, gen_random_uuid(), payload
  );

  IF receipt->>'status' IS DISTINCT FROM 'superseded' THEN
    RAISE EXCEPTION 'Completed plan was not superseded';
  END IF;

  RAISE NOTICE 'PASS 04: Independent worker duplicate';

  -- Simulate history cleanup.
  DELETE FROM public.household_items
  WHERE household_id = hid AND id = plan_id;

  receipt := public.complete_outbox_meal_plan(
    hid, op, payload
  );

  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'Historical operation receipt lost';
  END IF;

  RAISE NOTICE 'PASS 05: Replay after plan cleanup';

  -- Recreate a different version of the same calendar entry.
  modified_plan := jsonb_set(
    original_plan, '{portions}', '1'::jsonb
  );

  INSERT INTO public.household_items(
    household_id, id, kind, data
  )
  VALUES (hid, plan_id, 'plan', modified_plan);

  receipt := public.complete_outbox_meal_plan(
    hid, stale_op, payload
  );

  IF receipt->>'status' IS DISTINCT FROM 'superseded' THEN
    RAISE EXCEPTION 'Stale plan accepted';
  END IF;

  -- Replaying the original successful operation must not
  -- consume the recreated plan.
  PERFORM public.complete_outbox_meal_plan(
    hid, op, payload
  );

  SELECT data INTO STRICT actual
  FROM public.household_items
  WHERE household_id = hid AND id = plan_id;

  IF actual IS DISTINCT FROM modified_plan THEN
    RAISE EXCEPTION 'Recreated plan changed by historical replay';
  END IF;

  SELECT data INTO STRICT actual
  FROM public.household_items
  WHERE household_id = hid AND id = 'fictional-meal';

  IF actual->'portions' IS DISTINCT FROM '3'::jsonb THEN
    RAISE EXCEPTION 'Historical replay deducted portions';
  END IF;

  RAISE NOTICE 'PASS 06: Recreated and modified plan protection';

  BEGIN
    PERFORM public.complete_outbox_meal_plan(
      hid,
      op,
      jsonb_build_object(
        'planId', plan_id,
        'expected', modified_plan
      )
    );

    RAISE EXCEPTION 'Changed operation accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  RAISE NOTICE 'PASS 07: Immutable operation request';

  PERFORM set_config(
    'request.jwt.claim.sub',
    gen_random_uuid()::text,
    true
  );

  BEGIN
    PERFORM public.complete_outbox_meal_plan(
      hid, op, payload
    );

    RAISE EXCEPTION 'Unauthorized replay accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;

  RAISE NOTICE 'PASS 08: Household authorization';
END;
$$;

SET CONSTRAINTS ALL IMMEDIATE;

SELECT 'PASS: All 8 durable meal plan test groups' AS result;

ROLLBACK;
