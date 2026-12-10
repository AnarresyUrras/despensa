
-- Issue #55: Normalize legacy numeric meal identifiers.
--
-- DB-04 introduced strict validation of cloud record identifiers.
-- Legacy numeric JSON identifiers caused valid household records
-- to be rejected during synchronization.
--
-- This migration converts legacy identifiers and references
-- to strings without changing their values.
--
-- No schema changes or application changes are required.
-- The migration is transactional and idempotent.

BEGIN;

-- Normalize legacy meal IDs.
UPDATE public.household_items
SET data = jsonb_set(
    data,
    '{id}',
    to_jsonb(data->>'id')
)
WHERE kind = 'meal'
  AND jsonb_typeof(data->'id') = 'number'
  AND id = data->>'id';

-- Normalize meal references.
UPDATE public.household_items
SET data = jsonb_set(
    data,
    '{mealId}',
    to_jsonb(data->>'mealId')
)
WHERE kind IN ('plan', 'cook')
  AND jsonb_typeof(data->'mealId') = 'number';

-- Normalize archived legacy meal IDs,
-- preserving the original array order.
UPDATE public.household_data h
SET data = jsonb_set(
    h.data,
    '{freezerMeals}',
    (
        SELECT jsonb_agg(
            CASE
                WHEN jsonb_typeof(meal->'id') = 'number'
                THEN jsonb_set(
                    meal,
                    '{id}',
                    to_jsonb(meal->>'id')
                )
                ELSE meal
            END
            ORDER BY position
        )
        FROM jsonb_array_elements(
            h.data->'freezerMeals'
        ) WITH ORDINALITY AS items(meal, position)
    )
)
WHERE jsonb_typeof(h.data->'freezerMeals') = 'array'
  AND EXISTS (
      SELECT 1
      FROM jsonb_array_elements(
          h.data->'freezerMeals'
      ) AS meal
      WHERE jsonb_typeof(meal->'id') = 'number'
  );

-- Reject incomplete normalization.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.household_items
        WHERE id IS DISTINCT FROM data->>'id'
           OR jsonb_typeof(data->'id')
              IS DISTINCT FROM 'string'
           OR (
               kind IN ('plan', 'cook')
               AND jsonb_typeof(data->'mealId') = 'number'
           )
    ) THEN
        RAISE EXCEPTION
            'Invalid identifiers remain. Migration aborted.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.household_data h
        CROSS JOIN LATERAL jsonb_array_elements(
            CASE
                WHEN jsonb_typeof(h.data->'freezerMeals') = 'array'
                THEN h.data->'freezerMeals'
                ELSE '[]'::jsonb
            END
        ) AS meal
        WHERE jsonb_typeof(meal->'id') = 'number'
    ) THEN
        RAISE EXCEPTION
            'Legacy numeric IDs remain. Migration aborted.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.household_items p
        WHERE p.kind IN ('plan', 'cook')
          AND p.data ? 'mealId'
          AND NOT EXISTS (
              SELECT 1
              FROM public.household_items m
              WHERE m.household_id = p.household_id
                AND m.kind = 'meal'
                AND m.id = p.data->>'mealId'
          )
    ) THEN
        RAISE EXCEPTION
            'Orphaned meal reference. Migration aborted.';
    END IF;
END $$;

COMMIT;
