-- DB-02 (#7): execute ONLY in the dedicated test project.
-- Fictional records, simulated JWT identity and forced rollback.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE FUNCTION pg_temp.mutation_payload(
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

DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  failed_op uuid := gen_random_uuid();

  signature text :=
    'public.apply_household_mutation(uuid,uuid,jsonb)';

  original jsonb :=
    '{"id":"category-a","name":"Fictional pantry"}';

  updated jsonb :=
    '{"id":"category-a","name":"Fictional storage"}';

  payload jsonb;
  batch jsonb;
  receipt jsonb;
  actual jsonb;
BEGIN
  -- 1. RPC permissions.
  IF has_function_privilege('anon', signature, 'EXECUTE')
     OR has_function_privilege(
       'service_role', signature, 'EXECUTE'
     )
     OR NOT has_function_privilege(
       'authenticated', signature, 'EXECUTE'
     )
  THEN
    RAISE EXCEPTION 'Unexpected RPC permissions';
  END IF;

  RAISE NOTICE 'PASS 01: Least privilege';

  SELECT id INTO STRICT actor
  FROM auth.users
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
  VALUES
    (
      hid,
      'DB02 fictional mutation tests',
      upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
      actor
    ),
    (
      other_hid,
      'DB02 unrelated household',
      upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
      actor
    );

  INSERT INTO public.household_members(
    household_id, user_id, role
  )
  VALUES (hid, actor, 'owner');

  payload := pg_temp.mutation_payload(
    'category-a',
    'cat',
    'null'::jsonb,
    original
  );

  -- 2. Create a new record.
  receipt := public.apply_household_mutation(
    hid, op, payload
  );

  IF receipt->'replayed'
       IS DISTINCT FROM 'false'::jsonb
     OR receipt->>'action'
       IS DISTINCT FROM 'apply_household_mutation'
     OR receipt->'records'
       IS DISTINCT FROM
       '[{"id":"category-a","kind":"cat"}]'::jsonb
  THEN
    RAISE EXCEPTION 'Unexpected mutation receipt';
  END IF;

  SELECT data INTO actual
  FROM public.household_items
  WHERE household_id = hid AND id = 'category-a';

  IF actual IS DISTINCT FROM original THEN
    RAISE EXCEPTION 'Record creation failed';
  END IF;

  RAISE NOTICE 'PASS 02: Create record';

  -- 3. Lost response and duplicate delivery.
  receipt := public.apply_household_mutation(
    hid, op, payload
  );

  IF receipt->'replayed'
       IS DISTINCT FROM 'true'::jsonb
     OR (
       SELECT count(*)
       FROM public.household_items
       WHERE household_id = hid AND id = 'category-a'
     ) <> 1
  THEN
    RAISE EXCEPTION 'Idempotent replay failed';
  END IF;

  RAISE NOTICE 'PASS 03: Idempotent replay';

  -- 4. UUID reuse with different input.
  BEGIN
    PERFORM public.apply_household_mutation(
      hid,
      op,
      pg_temp.mutation_payload(
        'category-a', 'cat', original, updated
      )
    );

    RAISE EXCEPTION 'Changed retry accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  RAISE NOTICE 'PASS 04: Changed retry rejected';

  -- 5. Update with matching expected state.
  PERFORM public.apply_household_mutation(
    hid,
    gen_random_uuid(),
    pg_temp.mutation_payload(
      'category-a', 'cat', original, updated
    )
  );

  SELECT data INTO actual
  FROM public.household_items
  WHERE household_id = hid AND id = 'category-a';

  IF actual IS DISTINCT FROM updated THEN
    RAISE EXCEPTION 'Record update failed';
  END IF;

  RAISE NOTICE 'PASS 05: Expected-state update';

  -- 6. Replaying the old creation must not overwrite
  -- the newer version of the record.
  receipt := public.apply_household_mutation(
    hid, op, payload
  );

  SELECT data INTO actual
  FROM public.household_items
  WHERE household_id = hid AND id = 'category-a';

  IF receipt->'replayed'
       IS DISTINCT FROM 'true'::jsonb
     OR actual IS DISTINCT FROM updated
  THEN
    RAISE EXCEPTION 'Historical replay overwrote current state';
  END IF;

  RAISE NOTICE 'PASS 06: Historical replay preserves newer state';

  -- 7. Stale edit must fail.
  BEGIN
    PERFORM public.apply_household_mutation(
      hid,
      failed_op,
      pg_temp.mutation_payload(
        'category-a', 'cat', original, updated
      )
    );

    RAISE EXCEPTION 'Stale update accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN
    NULL;
  END;

  IF EXISTS (
    SELECT 1
    FROM public.inventory_operations
    WHERE household_id = hid
      AND operation_id = failed_op
  ) THEN
    RAISE EXCEPTION 'Failed operation ledger entry survived';
  END IF;

  RAISE NOTICE 'PASS 07: Stale edit rejected';

  -- 8. Mixed operation must roll back earlier writes
  -- if a later record conflicts.
  batch := '{
    "changes": [
      {
        "id": "a-new-category",
        "kind": "cat",
        "expected": null,
        "next": {
          "id": "a-new-category",
          "name": "Fictional new category"
        }
      },
      {
        "id": "category-a",
        "kind": "cat",
        "expected": {
          "id": "category-a",
          "name": "Incorrect expected state"
        },
        "next": null
      }
    ]
  }'::jsonb;

  BEGIN
    PERFORM public.apply_household_mutation(
      hid, failed_op, batch
    );

    RAISE EXCEPTION 'Conflicting batch accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN
    NULL;
  END;

  IF EXISTS (
    SELECT 1
    FROM public.household_items
    WHERE household_id = hid
      AND id = 'a-new-category'
  ) OR EXISTS (
    SELECT 1
    FROM public.inventory_operations
    WHERE household_id = hid
      AND operation_id = failed_op
  ) THEN
    RAISE EXCEPTION 'Partial batch survived rollback';
  END IF;

  RAISE NOTICE 'PASS 08: Transactional rollback';

  -- 9. Household isolation.
  BEGIN
    PERFORM public.apply_household_mutation(
      other_hid, gen_random_uuid(), payload
    );

    RAISE EXCEPTION 'Unauthorized household write accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;

  RAISE NOTICE 'PASS 09: Household isolation';

  -- 10. Prevent direct stock quantity changes.
  BEGIN
    PERFORM public.apply_household_mutation(
      hid,
      gen_random_uuid(),
      pg_temp.mutation_payload(
        'fictional-stock',
        'stock',
        'null'::jsonb,
        '{"id":"fictional-stock","closed":50,"opened":0}'
      )
    );

    RAISE EXCEPTION 'Generic stock write accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  RAISE NOTICE 'PASS 10: Stock workflow protection';

  -- 11. Reject creation of cooked portions.
  BEGIN
    PERFORM public.apply_household_mutation(
      hid,
      gen_random_uuid(),
      pg_temp.mutation_payload(
        'fictional-meal',
        'meal',
        'null'::jsonb,
        '{"id":"fictional-meal","portions":5,"small":0}'
      )
    );

    RAISE EXCEPTION 'Generic cooked meal accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  RAISE NOTICE 'PASS 11: Meal workflow protection';

  -- 12. Creating a recipe template remains supported.
  PERFORM public.apply_household_mutation(
    hid,
    gen_random_uuid(),
    pg_temp.mutation_payload(
      'fictional-recipe',
      'meal',
      'null'::jsonb,
      '{
        "id":"fictional-recipe",
        "name":"Fictional recipe",
        "portions":0,
        "small":0,
        "ingredients":[]
      }'
    )
  );

  IF NOT EXISTS (
    SELECT 1
    FROM public.household_items
    WHERE household_id = hid
      AND id = 'fictional-recipe'
      AND kind = 'meal'
      AND data->'portions' = '0'::jsonb
  ) THEN
    RAISE EXCEPTION 'Recipe template creation failed';
  END IF;

  RAISE NOTICE 'PASS 12: Zero-portion recipe template';

  -- 13. Generated shopping requirements cannot be written.
  BEGIN
    PERFORM public.apply_household_mutation(
      hid,
      gen_random_uuid(),
      pg_temp.mutation_payload(
        'auto:fictional-stock',
        'shopping',
        'null'::jsonb,
        '{
          "id":"auto:fictional-stock",
          "auto":true,
          "done":false,
          "qty":3
        }'
      )
    );

    RAISE EXCEPTION 'Generated shopping row accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  RAISE NOTICE 'PASS 13: Derived shopping protection';

  -- 14. Reject a fabricated purchase completion.
  BEGIN
    PERFORM public.apply_household_mutation(
      hid,
      gen_random_uuid(),
      pg_temp.mutation_payload(
        'bought:fictional',
        'shopping',
        'null'::jsonb,
        '{"id":"bought:fictional","auto":true,"done":true}'
      )
    );

    RAISE EXCEPTION 'Fabricated purchase accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  RAISE NOTICE 'PASS 14: Purchase workflow protection';

  -- 15. Reject duplicate record IDs in a batch.
  BEGIN
    PERFORM public.apply_household_mutation(
      hid,
      gen_random_uuid(),
      jsonb_build_object(
        'changes',
        (payload->'changes') || (payload->'changes')
      )
    );

    RAISE EXCEPTION 'Duplicate record accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  RAISE NOTICE 'PASS 15: Duplicate record rejection';

  -- 16. Reject attempts to change record kind.
  BEGIN
    PERFORM public.apply_household_mutation(
      hid,
      gen_random_uuid(),
      pg_temp.mutation_payload(
        'category-a', 'catalog', updated, updated
      )
    );

    RAISE EXCEPTION 'Record kind change accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN
    NULL;
  END;

  RAISE NOTICE 'PASS 16: Record kind protection';

  -- 17. Delete with matching expected state.
  payload := pg_temp.mutation_payload(
    'category-a',
    'cat',
    updated,
    'null'::jsonb
  );

  op := gen_random_uuid();

  PERFORM public.apply_household_mutation(
    hid, op, payload
  );

  IF EXISTS (
    SELECT 1
    FROM public.household_items
    WHERE household_id = hid
      AND id = 'category-a'
  ) THEN
    RAISE EXCEPTION 'Delete failed';
  END IF;

  RAISE NOTICE 'PASS 17: Expected-state deletion';

  -- 18. Recreate the record and replay the old deletion.
  -- Replaying must not delete the new record.
  PERFORM public.apply_household_mutation(
    hid,
    gen_random_uuid(),
    pg_temp.mutation_payload(
      'category-a', 'cat', 'null'::jsonb, original
    )
  );

  receipt := public.apply_household_mutation(
    hid, op, payload
  );

  SELECT data INTO actual
  FROM public.household_items
  WHERE household_id = hid AND id = 'category-a';

  IF receipt->'replayed'
       IS DISTINCT FROM 'true'::jsonb
     OR actual IS DISTINCT FROM original
  THEN
    RAISE EXCEPTION 'Replayed deletion removed recreated record';
  END IF;

  RAISE NOTICE 'PASS 18: Safe historical deletion replay';

  -- 19. Explicitly verify that missing membership
  -- blocks access even when the operation ID is known.
  PERFORM set_config(
    'request.jwt.claim.sub',
    gen_random_uuid()::text,
    true
  );

  BEGIN
    PERFORM public.apply_household_mutation(
      hid, op, payload
    );

    RAISE EXCEPTION 'Unauthorized replay accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;

  RAISE NOTICE 'PASS 19: Replay authorization';

END;
$$;

-- Force deferred BUG-01 checks before reporting success.
SET CONSTRAINTS ALL IMMEDIATE;

SELECT 'PASS: All 19 DB-02 household mutation test groups'
  AS result;

ROLLBACK;
