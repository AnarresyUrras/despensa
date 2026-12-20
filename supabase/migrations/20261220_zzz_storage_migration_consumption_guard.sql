BEGIN;
CREATE OR REPLACE FUNCTION public._guard_consumption_replenishment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  rule public.inventory_consumption_rules%ROWTYPE;
  old_total numeric;
  new_total numeric;
  due bigint;
  unit_changed boolean;
  old_unit text;
  new_unit text;
  storage_version integer;
  as_of date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
BEGIN
  IF OLD.kind <> 'stock' OR NEW.kind <> 'stock' THEN RETURN NEW; END IF;
  -- Staging validates unchanged quantities and checks all rule dependencies.
  IF OLD.household_id = NEW.household_id AND OLD.id = NEW.id AND EXISTS (
    SELECT 1 FROM public.household_storage_migration_transactions m
    JOIN public.household_storage_contracts c USING (household_id)
    WHERE m.household_id = OLD.household_id AND c.version = 1 AND c.writes_paused
      AND m.transaction_id = pg_current_xact_id_if_assigned()
  ) THEN RETURN NEW; END IF;
  SELECT c.version INTO storage_version FROM public.household_storage_contracts c
    WHERE c.household_id = OLD.household_id;
  IF storage_version = 2 THEN
    SELECT p.data->>'stockUnit' INTO old_unit FROM public.household_items p
      WHERE p.household_id = OLD.household_id AND p.kind = 'product'
        AND p.id = OLD.data->>'productId';
    SELECT p.data->>'stockUnit' INTO new_unit FROM public.household_items p
      WHERE p.household_id = NEW.household_id AND p.kind = 'product'
        AND p.id = NEW.data->>'productId';
    IF old_unit IS NULL OR new_unit IS NULL THEN
      RAISE EXCEPTION 'Missing normalized stock product unit' USING ERRCODE = '22023';
    END IF;
  ELSE
    old_unit := OLD.data->>'unit';
    new_unit := NEW.data->>'unit';
  END IF;
  IF NEW.data->'closed' IS NOT DISTINCT FROM OLD.data->'closed'
    AND NEW.data->'opened' IS NOT DISTINCT FROM OLD.data->'opened'
    AND new_unit IS NOT DISTINCT FROM old_unit THEN RETURN NEW; END IF;
  -- The existing shopping_decision_write_lock trigger has already locked the
  -- household (alphabetical BEFORE trigger order). Keep the same NOWAIT lock
  -- here as well, so standalone invocation does not invert row/household locks.
  PERFORM 1 FROM public.households h WHERE h.id = OLD.household_id FOR NO KEY UPDATE NOWAIT;
  SELECT * INTO rule FROM public.inventory_consumption_rules r
    WHERE r.household_id = OLD.household_id AND r.stock_id = OLD.id FOR UPDATE;
  IF NOT FOUND OR NOT rule.enabled THEN RETURN NEW; END IF;
  unit_changed := new_unit IS DISTINCT FROM old_unit;
  old_total := public._inventory_number(OLD.data->'closed',9007199254740991,false)
    + public._inventory_number(OLD.data->'opened',9007199254740991,false);
  new_total := public._inventory_number(NEW.data->'closed',9007199254740991,false)
    + public._inventory_number(NEW.data->'opened',9007199254740991,false);
  due := public._consumption_due_occurrences(rule.start_date,rule.interval_count,rule.interval_unit,as_of);
  IF old_unit IS NOT DISTINCT FROM rule.stock_unit
    AND (new_total > old_total OR unit_changed) AND due > rule.processed_occurrences THEN
    RAISE EXCEPTION 'Pending automatic consumption; reconcile inventory before replenishing'
      USING ERRCODE = '40001';
  END IF;
  -- Pause immediately on a unit change, even if no occurrence is due. A
  -- change away and back between scheduled runs cannot reactivate a rule.
  IF unit_changed OR new_unit IS DISTINCT FROM rule.stock_unit THEN
    UPDATE public.inventory_consumption_rules r SET enabled = false,
      revision = gen_random_uuid(), processed_occurrences = greatest(rule.processed_occurrences,due),
      updated_at = clock_timestamp()
      WHERE r.household_id = OLD.household_id AND r.stock_id = OLD.id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._guard_consumption_replenishment() FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
