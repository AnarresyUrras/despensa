-- BUG-01 (#10): invalidate stale automatic completion decisions durably.
-- Requires the DB-03 migrations and confirm_shopping_purchase.
-- No generated shopping rows or inventory quantities are written here.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Canonical application quantities are numeric; tolerate ordinary legacy
-- decimal strings without letting malformed values abort an inventory write.
CREATE FUNCTION public._shopping_number(v jsonb, fallback numeric)
RETURNS numeric LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN jsonb_typeof(v) IN ('number', 'string')
     AND length(btrim(v #>> '{}')) <= 64
     AND btrim(v #>> '{}') ~ '^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)$'
    THEN btrim(v #>> '{}')::numeric
    ELSE fallback
  END
$$;

CREATE FUNCTION public._shopping_name(v text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT lower(regexp_replace(coalesce(v, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'))
$$;

-- Match the existing normalization of legacy inventory units.
CREATE FUNCTION public._shopping_unit(v text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT nullif(CASE v
    WHEN 'paquetes' THEN 'Packungen'
    WHEN 'latas' THEN 'Dosen'
    WHEN 'tarros' THEN 'Gläser'
    WHEN 'bolsas' THEN 'Beutel'
    WHEN 'unidades' THEN 'Stück'
    WHEN 'cajas' THEN 'Kartons'
    WHEN 'ud' THEN 'Stk'
    ELSE v END, '')
$$;

-- Only decisions for automatic requirements are covered by this migration.
-- In particular, completed stock purchases and manual entries are not checks.
CREATE FUNCTION public._is_automatic_shopping_decision(v jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(
    (v->>'id' = 'check:' || (v->>'checkedFor')
      AND ((v->>'checkedFor') LIKE 'auto:%' OR (v->>'checkedFor') LIKE 'rez:%'))
    OR (v->'auto' = 'true'::jsonb AND v->'done' = 'true'::jsonb
      AND coalesce(v->>'stockId', '') = '' AND (v->>'id') LIKE 'rez:%'), false)
$$;

-- Compute the same requirements as deriveShoppingRequirements for canonical
-- inventory and recipe records: explicit stock ID first, then name in seq order.
-- The result is used only to invalidate decisions, never materialized as rows.
CREATE FUNCTION public._shopping_requirements_for_checks(hid uuid)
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
$$;

CREATE FUNCTION public._shopping_decision_valid(hid uuid, decision jsonb)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public._shopping_requirements_for_checks(hid) r
    WHERE r.requirement_id = coalesce(decision->>'checkedFor', decision->>'id')
      AND public._shopping_number(decision->'qty', 0) >= r.quantity
      AND (decision->>'unit') IS NOT DISTINCT FROM r.unit_name
      AND NOT EXISTS (
        SELECT 1 FROM public.household_items d
        WHERE d.household_id = hid AND d.kind = 'shopping'
          AND d.id = 'dismiss:' || r.requirement_id
          AND d.data->>'dismissalFor' = r.requirement_id
          AND public._shopping_number(d.data->'dismissedUntil', 0)
            > extract(epoch FROM statement_timestamp()) * 1000
      )
  )
$$;

-- Serialize relevant source and decision writes. DB-03 workflows already use
-- this household lock. NOWAIT prevents a row-lock/household-lock inversion
-- from becoming a deadlock in quantity adjustments or direct upserts.
CREATE FUNCTION public._lock_shopping_decision_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  old_hid uuid;
  new_hid uuid;
  target_hid uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    IF OLD.kind IN ('stock','meal','cook','shopping') THEN old_hid := OLD.household_id; END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    IF NEW.kind IN ('stock','meal','cook','shopping') THEN new_hid := NEW.household_id; END IF;
  END IF;

  FOR target_hid IN SELECT DISTINCT h FROM unnest(ARRAY[old_hid,new_hid]) AS x(h)
    WHERE h IS NOT NULL ORDER BY h
  LOOP
    PERFORM 1 FROM public.households WHERE id = target_hid FOR NO KEY UPDATE NOWAIT;
  END LOOP;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.kind = 'shopping' AND public._is_automatic_shopping_decision(OLD.data)
      AND OLD.data->'invalidated' = 'true'::jsonb
      AND NEW.data->'invalidated' IS DISTINCT FROM 'true'::jsonb THEN
      -- Only a fresh explicit check may replace a revoked check. An in-memory
      -- retry carrying the old token must not restore it after an ABA change.
      IF NEW.kind <> 'shopping' OR NEW.household_id <> OLD.household_id OR NEW.id <> OLD.id
        OR NEW.data->>'id' IS DISTINCT FROM NEW.id
        OR NEW.id IS DISTINCT FROM 'check:' || (NEW.data->>'checkedFor')
        OR NOT public._is_automatic_shopping_decision(NEW.data)
        OR coalesce(NEW.data->>'decisionToken', '') = ''
        OR NEW.data->>'decisionToken' IS NOT DISTINCT FROM OLD.data->>'decisionToken' THEN
        RAISE EXCEPTION 'Shopping decision was invalidated; check again' USING ERRCODE = '22023';
      END IF;
    END IF;
  END IF;

  IF TG_OP <> 'DELETE' THEN
    IF NEW.kind = 'shopping' AND public._is_automatic_shopping_decision(NEW.data)
      AND NEW.id = 'check:' || (NEW.data->>'checkedFor')
      AND NEW.data->'invalidated' IS DISTINCT FROM 'true'::jsonb
      AND NEW.data ? 'decisionToken' THEN
      IF jsonb_typeof(NEW.data->'decisionToken') IS DISTINCT FROM 'string'
        OR btrim(coalesce(NEW.data->>'decisionToken', '')) = ''
        OR NEW.id IS DISTINCT FROM NEW.data->>'id'
        OR NOT public._shopping_decision_valid(NEW.household_id, NEW.data) THEN
        RAISE EXCEPTION 'Shopping requirement changed; check again' USING ERRCODE = '22023';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END
$$;

-- At transaction completion evaluate the final state, not the intermediate
-- rows of a cooking workflow. Invalidation updates only existing decisions;
-- client=NULL ensures that the authoritative change is not treated as an echo.
CREATE FUNCTION public._reconcile_shopping_decisions()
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
      IF NEW.kind = 'meal' AND OLD.data->'ingredients' IS NOT DISTINCT FROM NEW.data->'ingredients' THEN RETURN NULL; END IF;
      IF NEW.kind = 'cook' AND OLD.data->'mealId' IS NOT DISTINCT FROM NEW.data->'mealId' THEN RETURN NULL; END IF;
    END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    IF OLD.kind IN ('stock','meal','cook') THEN old_hid := OLD.household_id; END IF;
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

CREATE TRIGGER shopping_decision_write_lock
BEFORE INSERT OR UPDATE OR DELETE ON public.household_items
FOR EACH ROW EXECUTE FUNCTION public._lock_shopping_decision_write();

CREATE CONSTRAINT TRIGGER shopping_reconcile_decisions
AFTER INSERT OR UPDATE OR DELETE ON public.household_items
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public._reconcile_shopping_decisions();

-- Do not revive decisions that were already stale at deployment time.
-- This is a flag-only backfill; apply with application writes paused.
UPDATE public.household_items i
SET data = jsonb_set(i.data, '{invalidated}', 'true'::jsonb), client = NULL
WHERE i.kind = 'shopping' AND public._is_automatic_shopping_decision(i.data)
  AND i.data->'invalidated' IS DISTINCT FROM 'true'::jsonb
  AND NOT public._shopping_decision_valid(i.household_id, i.data);

REVOKE ALL ON FUNCTION public._shopping_number(jsonb,numeric),
  public._shopping_name(text), public._shopping_unit(text),
  public._is_automatic_shopping_decision(jsonb),
  public._shopping_requirements_for_checks(uuid),
  public._shopping_decision_valid(uuid,jsonb),
  public._lock_shopping_decision_write(), public._reconcile_shopping_decisions()
FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
