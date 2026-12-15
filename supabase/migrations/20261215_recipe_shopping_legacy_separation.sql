-- Keep legacy package requirements separate from explicitly selected physical shopping entries.
-- Preserve PET-01 linked restock requirements and decision invalidation.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public._shopping_requirements_for_checks(hid uuid)
RETURNS TABLE(requirement_id text, quantity numeric, unit_name text)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH stocks AS (
    SELECT i.id, i.seq, i.data
    FROM public.household_items i
    WHERE i.household_id = hid AND i.kind = 'stock'
  ), ingredients AS (
    SELECT ing.value AS ingredient
    FROM public.household_items c
    JOIN public.household_items m
      ON m.household_id = c.household_id AND m.kind = 'meal'
     AND m.id = c.data->>'mealId'
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(m.data->'ingredients') = 'array'
        THEN m.data->'ingredients' ELSE '[]'::jsonb END
    ) AS ing(value)
    WHERE c.household_id = hid AND c.kind = 'cook'
      AND CASE WHEN jsonb_typeof(m.data->'recipeIngredients') = 'array'
        THEN jsonb_array_length(m.data->'recipeIngredients') = 0 ELSE true END
  ), resolved AS (
    SELECT matched.id AS stock_id,
      public._shopping_name(ingredient->>'name') AS name_key,
      coalesce(nullif(public._shopping_number(ingredient->'qty', 1), 0), 1) AS needed
    FROM ingredients
    LEFT JOIN LATERAL (
      SELECT s.id FROM stocks s
      WHERE s.id = ingredient->>'stockId'
        OR (coalesce(ingredient->>'name', '') <> ''
          AND public._shopping_name(s.data->>'name') = public._shopping_name(ingredient->>'name'))
      ORDER BY (s.id = ingredient->>'stockId') DESC NULLS LAST, s.seq, s.id
      LIMIT 1
    ) matched ON true
  ), by_stock AS (
    SELECT stock_id, sum(needed) AS needed FROM resolved
    WHERE stock_id IS NOT NULL GROUP BY stock_id
  ), requirements AS (
    SELECT 'auto:' || s.id AS rid,
      greatest(0, coalesce(n.needed, 0) + public._shopping_number(s.data->'min', 0)
        - public._shopping_number(s.data->'closed', 0)
        - public._shopping_number(s.data->'opened', 0)) AS qty,
      public._shopping_unit(s.data->>'unit') AS unit
    FROM stocks s LEFT JOIN by_stock n ON n.stock_id = s.id
    UNION ALL
    SELECT 'rez:' || name_key, sum(needed), NULL::text
    FROM resolved WHERE stock_id IS NULL AND name_key <> '' GROUP BY name_key
  )
  SELECT rid, qty, unit FROM requirements WHERE qty > 0
  UNION ALL
  SELECT i.id, public._shopping_number(i.data->'qty',0), public._shopping_unit(i.data->>'unit')
    FROM public.household_items i JOIN stocks s ON s.id=i.data->>'stockId'
    WHERE i.household_id=hid AND i.kind='shopping' AND i.id LIKE 'restock:%'
      AND i.data->'done'='false'::jsonb AND i.data->>'unit'=s.data->>'unit'
      AND public._shopping_number(i.data->'qty',0)>0
$$;

CREATE OR REPLACE FUNCTION public._reconcile_shopping_decisions()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  old_hid uuid;
  new_hid uuid;
  target_hid uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.household_id = NEW.household_id AND OLD.id = NEW.id AND OLD.kind = NEW.kind THEN
      IF NEW.kind = 'stock' AND OLD.seq = NEW.seq
        AND OLD.data->'name' IS NOT DISTINCT FROM NEW.data->'name'
        AND OLD.data->'unit' IS NOT DISTINCT FROM NEW.data->'unit'
        AND OLD.data->'closed' IS NOT DISTINCT FROM NEW.data->'closed'
        AND OLD.data->'opened' IS NOT DISTINCT FROM NEW.data->'opened'
        AND OLD.data->'min' IS NOT DISTINCT FROM NEW.data->'min' THEN RETURN NULL;
      END IF;
      IF NEW.kind = 'meal' AND OLD.data->'ingredients' IS NOT DISTINCT FROM NEW.data->'ingredients'
        AND OLD.data->'recipeIngredients' IS NOT DISTINCT FROM NEW.data->'recipeIngredients' THEN RETURN NULL; END IF;
      IF NEW.kind = 'cook' AND OLD.data->'mealId' IS NOT DISTINCT FROM NEW.data->'mealId' THEN RETURN NULL; END IF;
    END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    IF OLD.kind IN ('stock','meal','cook') OR (OLD.kind='shopping' AND OLD.id LIKE 'restock:%') THEN old_hid := OLD.household_id; END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    IF NEW.kind IN ('stock','meal','cook') OR
      (NEW.kind = 'shopping' AND NEW.id = 'dismiss:' || (NEW.data->>'dismissalFor')) THEN
      new_hid := NEW.household_id;
    END IF;
  END IF;

  FOR target_hid IN SELECT DISTINCT h FROM unnest(ARRAY[old_hid,new_hid]) AS x(h)
    WHERE h IS NOT NULL ORDER BY h
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.household_items i
      WHERE i.household_id = target_hid AND i.kind = 'shopping'
        AND public._is_automatic_shopping_decision(i.data)
        AND i.data->'invalidated' IS DISTINCT FROM 'true'::jsonb
    ) THEN CONTINUE; END IF;

    -- Calculate requirements once per affected household and trigger invocation.
    WITH requirements AS MATERIALIZED (
      SELECT * FROM public._shopping_requirements_for_checks(target_hid)
    )
    UPDATE public.household_items i
    SET data = jsonb_set(i.data, '{invalidated}', 'true'::jsonb), client = NULL
    WHERE i.household_id = target_hid AND i.kind = 'shopping'
      AND public._is_automatic_shopping_decision(i.data)
      AND i.data->'invalidated' IS DISTINCT FROM 'true'::jsonb
      AND NOT EXISTS (
        SELECT 1 FROM requirements r
        WHERE r.requirement_id = coalesce(i.data->>'checkedFor', i.data->>'id')
          AND public._shopping_number(i.data->'qty', 0) >= r.quantity
          AND (i.data->>'unit') IS NOT DISTINCT FROM r.unit_name
          AND NOT EXISTS (
            SELECT 1 FROM public.household_items d
            WHERE d.household_id = target_hid AND d.kind = 'shopping'
              AND d.id = 'dismiss:' || r.requirement_id
              AND d.data->>'dismissalFor' = r.requirement_id
              AND public._shopping_number(d.data->'dismissedUntil', 0)
                > extract(epoch FROM statement_timestamp()) * 1000
          )
      );
  END LOOP;
  RETURN NULL;
END
$$;

-- Revoke obsolete decisions without modifying quantities or purchase history.
UPDATE public.household_items i
SET data = jsonb_set(i.data, '{invalidated}', 'true'::jsonb), client = NULL
WHERE i.kind = 'shopping' AND public._is_automatic_shopping_decision(i.data)
  AND i.data->'invalidated' IS DISTINCT FROM 'true'::jsonb
  AND NOT public._shopping_decision_valid(i.household_id, i.data);
COMMIT;
