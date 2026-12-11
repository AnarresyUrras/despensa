-- DB-02 (#7): extended server regression tests.
-- Execute ONLY in the dedicated test project.
-- All fictional fixtures are rolled back.

BEGIN;

SET LOCAL lock_timeout = '5s';

-- Prepare fixtures with administrative privileges.
DO $$
DECLARE
  actor uuid;
  other_actor uuid;
  hid uuid := gen_random_uuid();
  today_berlin date :=
    (clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
BEGIN
  SELECT id INTO STRICT actor
  FROM auth.users
  ORDER BY id
  LIMIT 1;

  SELECT id INTO other_actor
  FROM auth.users
  WHERE id <> actor
  ORDER BY id
  LIMIT 1;

  PERFORM set_config(
    'db02.household', hid::text, true
  );

  PERFORM set_config(
    'db02.actor', actor::text, true
  );

  PERFORM set_config(
    'db02.other_actor',
    coalesce(other_actor::text, ''),
    true
  );

  PERFORM set_config(
    'request.jwt.claim.sub', actor::text, true
  );

  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'sub', actor,
      'role', 'authenticated'
    )::text,
    true
  );

  INSERT INTO public.households(
    id, name, join_code, created_by
  )
  VALUES (
    hid,
    'DB02 extended fictional tests',
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
    actor
  );

  INSERT INTO public.household_members(
    household_id, user_id, role
  )
  VALUES (hid, actor, 'owner');

  IF other_actor IS NOT NULL THEN
    INSERT INTO public.household_members(
      household_id, user_id, role
    )
    VALUES (hid, other_actor, 'member');
  END IF;

  INSERT INTO public.household_items(
    household_id, id, kind, data
  )
  VALUES
    (
      hid,
      'stock-a',
      'stock',
      '{
        "id":"stock-a",
        "name":"Fictional beans",
        "closed":2,
        "opened":0,
        "min":5,
        "unit":"Dosen",
        "location":"Schrank 1"
      }'
    ),
    (
      hid,
      'recipe-a',
      'meal',
      '{
        "id":"recipe-a",
        "name":"Fictional recipe",
        "portions":4,
        "small":0,
        "ingredients":[]
      }'
    ),
    (
      hid,
      'plan:' || (today_berlin - 1)::text,
      'plan',
      jsonb_build_object(
        'id', 'plan:' || (today_berlin - 1)::text,
        'date', (today_berlin - 1)::text,
        'mealId', 'recipe-a',
        'mealName', 'Fictional recipe',
        'portions', 2,
        'done', true,
        'completion', jsonb_build_object(
          'movementId', null,
          'deducted', 2,
          'shortfall', 0
        )
      )
    );
END;
$$;

SET CONSTRAINTS shopping_reconcile_decisions IMMEDIATE;

CREATE FUNCTION pg_temp.db02_payload(
  p_id text,
  p_kind text,
  p_expected jsonb,
  p_next jsonb
)
RETURNS jsonb
LANGUAGE sql
AS $$
  SELECT jsonb_build_object(
    'changes',
    jsonb_build_array(
      jsonb_build_object(
        'id', p_id,
        'kind', p_kind,
        'expected', p_expected,
        'next', p_next
      )
    )
  );
$$;

-- Execute application RPC calls with the authenticated role.
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  hid uuid :=
    current_setting('db02.household')::uuid;

  actor uuid :=
    current_setting('db02.actor')::uuid;

  other_actor uuid :=
    nullif(
      current_setting('db02.other_actor'), ''
    )::uuid;

  check_id text := 'check:auto:stock-a';

  check_op uuid := gen_random_uuid();

  check_data jsonb := jsonb_build_object(
    'id', check_id,
    'checkedFor', 'auto:stock-a',
    'decisionToken', gen_random_uuid()::text,
    'name', 'Fictional beans',
    'qty', 3,
    'unit', 'Dosen',
    'auto', true,
    'done', false
  );

  today_berlin date :=
    (clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date;

  plan_id text :=
    'plan:' || (today_berlin + 1)::text;

  completed_plan_id text :=
    'plan:' || (today_berlin - 1)::text;

  plan_data jsonb;
  updated_plan jsonb;
  completed_plan jsonb;
  invalidated_check jsonb;
  fresh_check jsonb;
  dismissal jsonb;

  payload jsonb;
  check_payload jsonb;
  receipt jsonb;
  actual jsonb;
BEGIN
  -- 1. Verify the actual database role and simulated identity.
  IF current_user <> 'authenticated'
     OR auth.uid() IS DISTINCT FROM actor
  THEN
    RAISE EXCEPTION 'Unexpected execution identity';
  END IF;

  IF has_table_privilege(
    current_user,
    'public.inventory_operations',
    'SELECT'
  ) OR has_table_privilege(
    current_user,
    'public.inventory_operations',
    'INSERT'
  ) OR has_table_privilege(
    current_user,
    'public.inventory_operations',
    'UPDATE'
  ) OR has_table_privilege(
    current_user,
    'public.inventory_operations',
    'DELETE'
  ) THEN
    RAISE EXCEPTION 'Unexpected direct ledger access';
  END IF;

  RAISE NOTICE 'PASS 01: Authenticated role and private ledger';

  -- 2. Create a valid automatic shopping check.
  check_payload := pg_temp.db02_payload(
    check_id,
    'shopping',
    'null'::jsonb,
    check_data
  );

  receipt := public.apply_household_mutation(
    hid, check_op, check_payload
  );

  SELECT data INTO actual
  FROM public.household_items
  WHERE household_id = hid AND id = check_id;

  IF actual IS DISTINCT FROM check_data
     OR receipt->'replayed'
        IS DISTINCT FROM 'false'::jsonb
  THEN
    RAISE EXCEPTION 'Shopping check creation failed';
  END IF;

  RAISE NOTICE 'PASS 02: Valid automatic shopping check';

  -- 3. Increase the shopping shortage through DB-03.
  PERFORM public.adjust_inventory_quantity(
    hid,
    gen_random_uuid(),
    'stock-a',
    'closed',
    -1
  );

  SELECT data INTO invalidated_check
  FROM public.household_items
  WHERE household_id = hid AND id = check_id;

  IF invalidated_check->'invalidated'
     IS DISTINCT FROM 'true'::jsonb
  THEN
    RAISE EXCEPTION 'Shopping check was not invalidated';
  END IF;

  RAISE NOTICE 'PASS 03: DB-03 and BUG-01 compatibility';

  -- 4. Replaying a historical check cannot restore it.
  receipt := public.apply_household_mutation(
    hid, check_op, check_payload
  );

  SELECT data INTO actual
  FROM public.household_items
  WHERE household_id = hid AND id = check_id;

  IF receipt->'replayed'
       IS DISTINCT FROM 'true'::jsonb
     OR actual IS DISTINCT FROM invalidated_check
  THEN
    RAISE EXCEPTION 'Historical check was restored';
  END IF;

  RAISE NOTICE 'PASS 04: Invalidated check remains invalid';

  -- 5. A new operation based on the stale check must fail.
  BEGIN
    PERFORM public.apply_household_mutation(
      hid,
      gen_random_uuid(),
      pg_temp.db02_payload(
        check_id,
        'shopping',
        check_data,
        check_data
      )
    );

    RAISE EXCEPTION 'Stale shopping decision accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN
    NULL;
  END;

  RAISE NOTICE 'PASS 05: Stale shopping decision rejected';

  -- 6. A fresh decision can replace an invalidated check.
  fresh_check := check_data || jsonb_build_object(
    'qty', 4,
    'decisionToken', gen_random_uuid()::text
  );

  PERFORM public.apply_household_mutation(
    hid,
    gen_random_uuid(),
    pg_temp.db02_payload(
      check_id,
      'shopping',
      invalidated_check,
      fresh_check
    )
  );

  SELECT data INTO actual
  FROM public.household_items
  WHERE household_id = hid AND id = check_id;

  IF actual IS DISTINCT FROM fresh_check THEN
    RAISE EXCEPTION 'Fresh decision rejected';
  END IF;

  RAISE NOTICE 'PASS 06: Fresh shopping decision';

  -- 7. Dismiss a requirement and remove its check atomically.
  dismissal := jsonb_build_object(
    'id', 'dismiss:auto:stock-a',
    'dismissalFor', 'auto:stock-a',
    'dismissedUntil',
      floor(extract(epoch FROM clock_timestamp()) * 1000)
      + 86400000,
    'name', 'Fictional beans',
    'auto', true,
    'done', false,
    'qty', 1
  );

  payload := jsonb_build_object(
    'changes',
    jsonb_build_array(
      jsonb_build_object(
        'id', check_id,
        'kind', 'shopping',
        'expected', fresh_check,
        'next', null
      ),
      jsonb_build_object(
        'id', 'dismiss:auto:stock-a',
        'kind', 'shopping',
        'expected', null,
        'next', dismissal
      )
    )
  );

  PERFORM public.apply_household_mutation(
    hid, gen_random_uuid(), payload
  );

  IF EXISTS (
    SELECT 1
    FROM public.household_items
    WHERE household_id = hid AND id = check_id
  ) THEN
    RAISE EXCEPTION 'Dismissed check still exists';
  END IF;

  SELECT data INTO actual
  FROM public.household_items
  WHERE household_id = hid
    AND id = 'dismiss:auto:stock-a';

  IF actual IS DISTINCT FROM dismissal THEN
    RAISE EXCEPTION 'Dismissal was not persisted';
  END IF;

  RAISE NOTICE 'PASS 07: Atomic shopping dismissal';

  -- 8. Restore the dismissed requirement.
  PERFORM public.apply_household_mutation(
    hid,
    gen_random_uuid(),
    pg_temp.db02_payload(
      'dismiss:auto:stock-a',
      'shopping',
      dismissal,
      'null'::jsonb
    )
  );

  IF EXISTS (
    SELECT 1
    FROM public.household_items
    WHERE household_id = hid
      AND id = 'dismiss:auto:stock-a'
  ) THEN
    RAISE EXCEPTION 'Shopping restoration failed';
  END IF;

  RAISE NOTICE 'PASS 08: Shopping restoration';

  -- 9. Generic shopping mutations cannot alter stock.
  SELECT data INTO actual
  FROM public.household_items
  WHERE household_id = hid AND id = 'stock-a';

  IF actual->'closed' IS DISTINCT FROM '1'::jsonb
     OR actual->'opened' IS DISTINCT FROM '0'::jsonb
  THEN
    RAISE EXCEPTION 'Shopping decisions changed inventory';
  END IF;

  BEGIN
    PERFORM public.apply_household_mutation(
      hid,
      gen_random_uuid(),
      pg_temp.db02_payload(
        'fictional-linked-purchase',
        'shopping',
        'null'::jsonb,
        '{
          "id":"fictional-linked-purchase",
          "stockId":"stock-a",
          "name":"Fictional beans",
          "qty":50,
          "done":true
        }'
      )
    );

    RAISE EXCEPTION 'Fabricated linked purchase accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  RAISE NOTICE 'PASS 09: Shopping and inventory separation';

  -- 10. Create a future meal plan.
  plan_data := jsonb_build_object(
    'id', plan_id,
    'date', (today_berlin + 1)::text,
    'mealId', 'recipe-a',
    'mealName', 'Fictional recipe',
    'portions', 2,
    'done', false
  );

  PERFORM public.apply_household_mutation(
    hid,
    gen_random_uuid(),
    pg_temp.db02_payload(
      plan_id,
      'plan',
      'null'::jsonb,
      plan_data
    )
  );

  SELECT data INTO actual
  FROM public.household_items
  WHERE household_id = hid AND id = plan_id;

  IF actual IS DISTINCT FROM plan_data THEN
    RAISE EXCEPTION 'Plan creation failed';
  END IF;

  RAISE NOTICE 'PASS 10: Future meal plan creation';

  -- 11. Change a pending plan.
  updated_plan := jsonb_set(
    plan_data,
    '{portions}',
    '3'::jsonb
  );

  PERFORM public.apply_household_mutation(
    hid,
    gen_random_uuid(),
    pg_temp.db02_payload(
      plan_id,
      'plan',
      plan_data,
      updated_plan
    )
  );

  SELECT data INTO actual
  FROM public.household_items
  WHERE household_id = hid AND id = plan_id;

  IF actual IS DISTINCT FROM updated_plan THEN
    RAISE EXCEPTION 'Plan update failed';
  END IF;

  RAISE NOTICE 'PASS 11: Pending plan update';

  -- 12. Reject deletion based on a stale plan snapshot.
  BEGIN
    PERFORM public.apply_household_mutation(
      hid,
      gen_random_uuid(),
      pg_temp.db02_payload(
        plan_id,
        'plan',
        plan_data,
        'null'::jsonb
      )
    );

    RAISE EXCEPTION 'Stale plan deletion accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN
    NULL;
  END;

  RAISE NOTICE 'PASS 12: Stale plan deletion rejected';

  -- 13. Generic mutations cannot complete a plan.
  BEGIN
    PERFORM public.apply_household_mutation(
      hid,
      gen_random_uuid(),
      pg_temp.db02_payload(
        plan_id,
        'plan',
        updated_plan,
        jsonb_set(
          updated_plan,
          '{done}',
          'true'::jsonb
        )
      )
    );

    RAISE EXCEPTION 'Generic plan completion accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  RAISE NOTICE 'PASS 13: Atomic plan completion protection';

  -- 14. Reject a reference to a nonexistent recipe.
  BEGIN
    PERFORM public.apply_household_mutation(
      hid,
      gen_random_uuid(),
      pg_temp.db02_payload(
        plan_id,
        'plan',
        updated_plan,
        jsonb_set(
          updated_plan,
          '{mealId}',
          '"nonexistent-recipe"'::jsonb
        )
      )
    );

    RAISE EXCEPTION 'Invalid recipe reference accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN
    NULL;
  END;

  RAISE NOTICE 'PASS 14: Missing recipe conflict';

  -- 15. Completed plans cannot be reset.
  SELECT data INTO completed_plan
  FROM public.household_items
  WHERE household_id = hid
    AND id = completed_plan_id;

  BEGIN
    PERFORM public.apply_household_mutation(
      hid,
      gen_random_uuid(),
      pg_temp.db02_payload(
        completed_plan_id,
        'plan',
        completed_plan,
        jsonb_set(
          completed_plan - 'completion',
          '{done}',
          'false'::jsonb
        )
      )
    );

    RAISE EXCEPTION 'Completed plan was reopened';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  RAISE NOTICE 'PASS 15: Completed plan protection';

  -- 16. Historical plan cleanup remains supported.
  PERFORM public.apply_household_mutation(
    hid,
    gen_random_uuid(),
    pg_temp.db02_payload(
      completed_plan_id,
      'plan',
      completed_plan,
      'null'::jsonb
    )
  );

  IF EXISTS (
    SELECT 1
    FROM public.household_items
    WHERE household_id = hid
      AND id = completed_plan_id
  ) THEN
    RAISE EXCEPTION 'Plan history cleanup failed';
  END IF;

  RAISE NOTICE 'PASS 16: Historical plan cleanup';

  -- 17. A second member cannot replay the first
  -- member's operation identifier.
  IF other_actor IS NOT NULL THEN
    PERFORM set_config(
      'request.jwt.claim.sub',
      other_actor::text,
      true
    );

    PERFORM set_config(
      'request.jwt.claims',
      jsonb_build_object(
        'sub', other_actor,
        'role', 'authenticated'
      )::text,
      true
    );

    IF auth.uid() IS DISTINCT FROM other_actor THEN
      RAISE EXCEPTION 'Identity switch failed';
    END IF;

    BEGIN
      PERFORM public.apply_household_mutation(
        hid, check_op, check_payload
      );

      RAISE EXCEPTION 'Cross-user replay accepted';
    EXCEPTION WHEN SQLSTATE '22023' THEN
      NULL;
    END;

    RAISE NOTICE 'PASS 17: Cross-user replay protection';
  ELSE
    RAISE NOTICE 'SKIP 17: A second test account is required';
  END IF;

  PERFORM set_config(
    'request.jwt.claim.sub',
    actor::text,
    true
  );

  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'sub', actor,
      'role', 'authenticated'
    )::text,
    true
  );
END;
$$;

RESET ROLE;

SET CONSTRAINTS ALL IMMEDIATE;

-- Capture the result before rolling back local settings.
SELECT
  'PASS: DB-02 extended server regression tests' AS result,
  CASE
    WHEN current_setting('db02.other_actor') = ''
      THEN 16
    ELSE 17
  END AS passed_groups,
  CASE
    WHEN current_setting('db02.other_actor') = ''
      THEN 1
    ELSE 0
  END AS skipped_groups;

ROLLBACK;
