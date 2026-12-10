
-- Issue #55: Legacy meal identifier migration regression tests.
--
-- Run ONLY against a dedicated, disposable test database using psql.
-- Never run this script against production.
--
-- Prerequisites:
--   - Application schema and migrations installed.
--   - At least one fictional Auth user.
--   - No unrelated invalid identifiers or orphaned meal references.

\set ON_ERROR_STOP on

-- ============================================================
-- Test setup
-- ============================================================

BEGIN;

CREATE TEMP TABLE issue55_context (
    household_id uuid NOT NULL
);

DO $$
DECLARE
    actor uuid;
    hid uuid := gen_random_uuid();
BEGIN
    SELECT id INTO STRICT actor
    FROM auth.users
    LIMIT 1;

    INSERT INTO issue55_context VALUES (hid);

    INSERT INTO public.households (
        id, name, join_code, created_by
    )
    VALUES (
        hid,
        'Issue 55 migration tests',
        upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
        actor
    );

    INSERT INTO public.household_members (
        household_id, user_id, role
    )
    VALUES (hid, actor, 'owner');

    INSERT INTO public.household_items (
        household_id, id, kind, data
    )
    VALUES
        (
            hid, '123456', 'meal',
            '{"id":123456,"name":"Legacy stew","portions":9,"small":2}'::jsonb
        ),
        (
            hid, 'modern-meal', 'meal',
            '{"id":"modern-meal","name":"Modern stew","portions":5,"small":1}'::jsonb
        ),
        (
            hid, 'plan:2099-01-01', 'plan',
            '{"id":"plan:2099-01-01","date":"2099-01-01","mealId":123456,"portions":2,"done":false}'::jsonb
        ),
        (
            hid, 'plan:2099-01-02', 'plan',
            '{"id":"plan:2099-01-02","date":"2099-01-02","mealId":"modern-meal","portions":1,"done":false}'::jsonb
        ),
        (
            hid, 'cook:test', 'cook',
            '{"id":"cook:test","mealId":123456,"name":"Legacy stew"}'::jsonb
        ),
        (
            hid, 'stock:test', 'stock',
            '{"id":"stock:test","name":"Fictional product","closed":4,"opened":1}'::jsonb
        );

    INSERT INTO public.household_data (
        household_id, data
    )
    VALUES (
        hid,
        '{
            "freezerMeals": [
                {"id":123456,"name":"Legacy stew","portions":9},
                {"id":"modern-meal","name":"Modern stew","portions":5},
                {"id":789012,"name":"Legacy soup","portions":3}
            ],
            "stock": [],
            "plan": []
        }'::jsonb
    );
END $$;

-- Preserve the original records for comparison.

CREATE TEMP TABLE issue55_original_items AS
SELECT *
FROM public.household_items
WHERE household_id = (
    SELECT household_id FROM issue55_context
);

CREATE TEMP TABLE issue55_original_legacy AS
SELECT *
FROM public.household_data
WHERE household_id = (
    SELECT household_id FROM issue55_context
);

COMMIT;

-- ============================================================
-- Apply the actual migration
-- ============================================================

\ir ../migrations/20261210_normalize_legacy_meal_ids.sql

-- ============================================================
-- Test migration results
-- ============================================================

DO $$
DECLARE
    hid uuid;
    actual jsonb;
    expected jsonb;
    original_count bigint;
    actual_count bigint;
BEGIN
    SELECT household_id INTO STRICT hid
    FROM issue55_context;

    -- Test 1: Preserve the number of records.

    SELECT COUNT(*) INTO original_count
    FROM issue55_original_items;

    SELECT COUNT(*) INTO actual_count
    FROM public.household_items
    WHERE household_id = hid;

    IF actual_count IS DISTINCT FROM original_count THEN
        RAISE EXCEPTION 'Test 1 failed: record count changed';
    END IF;

    RAISE NOTICE 'PASS: record count preserved';

    -- Test 2: Convert numeric meal identifiers.

    SELECT data INTO actual
    FROM public.household_items
    WHERE household_id = hid AND id = '123456';

    IF actual->'id' IS DISTINCT FROM '"123456"'::jsonb THEN
        RAISE EXCEPTION 'Test 2 failed: numeric meal ID not normalized';
    END IF;

    RAISE NOTICE 'PASS: numeric meal ID normalized';

    -- Test 3: Preserve all other meal properties.

    SELECT data - 'id' INTO expected
    FROM issue55_original_items
    WHERE id = '123456';

    IF (actual - 'id') IS DISTINCT FROM expected THEN
        RAISE EXCEPTION 'Test 3 failed: meal properties changed';
    END IF;

    RAISE NOTICE 'PASS: meal properties preserved';

    -- Test 4: Normalize meal plan references.

    SELECT data INTO actual
    FROM public.household_items
    WHERE household_id = hid AND id = 'plan:2099-01-01';

    SELECT data INTO expected
    FROM issue55_original_items
    WHERE id = 'plan:2099-01-01';

    expected := jsonb_set(
        expected,
        '{mealId}',
        '"123456"'::jsonb
    );

    IF actual IS DISTINCT FROM expected THEN
        RAISE EXCEPTION 'Test 4 failed: plan reference not normalized correctly';
    END IF;

    RAISE NOTICE 'PASS: meal plan reference normalized';

    -- Test 5: Normalize cooking references.

    SELECT data INTO actual
    FROM public.household_items
    WHERE household_id = hid AND id = 'cook:test';

    SELECT data INTO expected
    FROM issue55_original_items
    WHERE id = 'cook:test';

    expected := jsonb_set(
        expected,
        '{mealId}',
        '"123456"'::jsonb
    );

    IF actual IS DISTINCT FROM expected THEN
        RAISE EXCEPTION 'Test 5 failed: cooking reference not normalized correctly';
    END IF;

    RAISE NOTICE 'PASS: cooking reference normalized';

    -- Test 6: Preserve already normalized and unrelated records.

    IF EXISTS (
        SELECT 1
        FROM issue55_original_items original
        LEFT JOIN public.household_items current
          ON current.household_id = original.household_id
         AND current.id = original.id
        WHERE original.id IN (
            'modern-meal',
            'plan:2099-01-02',
            'stock:test'
        )
        AND to_jsonb(current) IS DISTINCT FROM to_jsonb(original)
    ) THEN
        RAISE EXCEPTION 'Test 6 failed: unrelated records changed';
    END IF;

    RAISE NOTICE 'PASS: unrelated records preserved';

    -- Test 7: Preserve primary keys and sequence values.

    IF EXISTS (
        SELECT 1
        FROM issue55_original_items original
        LEFT JOIN public.household_items current
          ON current.household_id = original.household_id
         AND current.id = original.id
        WHERE current.id IS NULL
           OR current.seq IS DISTINCT FROM original.seq
           OR current.kind IS DISTINCT FROM original.kind
           OR current.created_at IS DISTINCT FROM original.created_at
    ) THEN
        RAISE EXCEPTION 'Test 7 failed: record identity changed';
    END IF;

    RAISE NOTICE 'PASS: record identity preserved';

    -- Test 8: Normalize archived meals and preserve array order.

    SELECT data INTO actual
    FROM public.household_data
    WHERE household_id = hid;

    SELECT data INTO expected
    FROM issue55_original_legacy;

    expected := jsonb_set(
        expected,
        '{freezerMeals,0,id}',
        '"123456"'::jsonb
    );

    expected := jsonb_set(
        expected,
        '{freezerMeals,2,id}',
        '"789012"'::jsonb
    );

    IF actual IS DISTINCT FROM expected THEN
        RAISE EXCEPTION 'Test 8 failed: archived data or array order changed';
    END IF;

    RAISE NOTICE 'PASS: archived meals normalized and order preserved';

    -- Test 9: Verify referential integrity.

    IF EXISTS (
        SELECT 1
        FROM public.household_items p
        WHERE p.household_id = hid
          AND p.kind IN ('plan', 'cook')
          AND NOT EXISTS (
              SELECT 1
              FROM public.household_items m
              WHERE m.household_id = p.household_id
                AND m.kind = 'meal'
                AND m.data->'id' = p.data->'mealId'
          )
    ) THEN
        RAISE EXCEPTION 'Test 9 failed: orphaned meal reference';
    END IF;

    RAISE NOTICE 'PASS: referential integrity preserved';

    -- Test 10: Verify strict cloud identifier validation.

    IF EXISTS (
        SELECT 1
        FROM public.household_items
        WHERE household_id = hid
          AND (
              jsonb_typeof(data->'id') IS DISTINCT FROM 'string'
              OR id IS DISTINCT FROM data->>'id'
          )
    ) THEN
        RAISE EXCEPTION 'Test 10 failed: invalid cloud identifiers remain';
    END IF;

    RAISE NOTICE 'PASS: strict cloud identifier validation';
END $$;

-- ============================================================
-- Test idempotency
-- ============================================================

CREATE TEMP TABLE issue55_normalized_items AS
SELECT *
FROM public.household_items
WHERE household_id = (
    SELECT household_id FROM issue55_context
);

CREATE TEMP TABLE issue55_normalized_legacy AS
SELECT *
FROM public.household_data
WHERE household_id = (
    SELECT household_id FROM issue55_context
);

-- Execute the same migration again.

\ir ../migrations/20261210_normalize_legacy_meal_ids.sql

DO $$
DECLARE
    hid uuid;
BEGIN
    SELECT household_id INTO STRICT hid
    FROM issue55_context;

    -- Test 11: Repeated migration must not change active records.

    IF EXISTS (
        (
            SELECT *
            FROM public.household_items
            WHERE household_id = hid

            EXCEPT

            SELECT *
            FROM issue55_normalized_items
        )

        UNION ALL

        (
            SELECT *
            FROM issue55_normalized_items

            EXCEPT

            SELECT *
            FROM public.household_items
            WHERE household_id = hid
        )
    ) THEN
        RAISE EXCEPTION 'Test 11 failed: migration is not idempotent';
    END IF;

    RAISE NOTICE 'PASS: active record idempotency';

    -- Test 12: Repeated migration must not change archived data.

    IF EXISTS (
        (
            SELECT *
            FROM public.household_data
            WHERE household_id = hid

            EXCEPT

            SELECT *
            FROM issue55_normalized_legacy
        )

        UNION ALL

        (
            SELECT *
            FROM issue55_normalized_legacy

            EXCEPT

            SELECT *
            FROM public.household_data
            WHERE household_id = hid
        )
    ) THEN
        RAISE EXCEPTION 'Test 12 failed: archived migration is not idempotent';
    END IF;

    RAISE NOTICE 'PASS: archived record idempotency';
END $$;

-- ============================================================
-- Clean up fictional household
-- ============================================================

BEGIN;

DELETE FROM public.households
WHERE id = (
    SELECT household_id FROM issue55_context
);

DROP TABLE issue55_original_items;
DROP TABLE issue55_original_legacy;
DROP TABLE issue55_normalized_items;
DROP TABLE issue55_normalized_legacy;
DROP TABLE issue55_context;

COMMIT;

SELECT 'PASS: all 12 issue #55 migration checks completed' AS result;
