BEGIN;
CREATE OR REPLACE FUNCTION public._reconcile_shopping_decisions()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
    -- Legacy requirements cannot interpret normalized stock during staging.
    IF EXISTS (
      SELECT 1 FROM public.household_storage_migration_transactions m
      JOIN public.household_storage_contracts c USING (household_id)
      WHERE m.household_id = target_hid AND c.version = 1 AND c.writes_paused
        AND m.transaction_id = pg_current_xact_id_if_assigned()
    ) THEN CONTINUE; END IF;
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
$function$;
REVOKE ALL ON FUNCTION public._reconcile_shopping_decisions() FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
