BEGIN;
CREATE OR REPLACE FUNCTION public._guard_consumption_replenishment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  rule public.inventory_consumption_rules%ROWTYPE;
  old_total numeric;
  new_total numeric;
  due bigint;
  unit_changed boolean;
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
  IF NEW.data->'closed' IS NOT DISTINCT FROM OLD.data->'closed'
    AND NEW.data->'opened' IS NOT DISTINCT FROM OLD.data->'opened'
    AND NEW.data->'unit' IS NOT DISTINCT FROM OLD.data->'unit' THEN RETURN NEW; END IF;
  -- The existing shopping_decision_write_lock trigger has already locked the
  -- household (alphabetical BEFORE trigger order). Keep the same NOWAIT lock
  -- here as well, so standalone invocation does not invert row/household locks.
  PERFORM 1 FROM public.households h WHERE h.id = OLD.household_id FOR NO KEY UPDATE NOWAIT;
  SELECT * INTO rule FROM public.inventory_consumption_rules r
    WHERE r.household_id = OLD.household_id AND r.stock_id = OLD.id FOR UPDATE;
  IF NOT FOUND OR NOT rule.enabled THEN RETURN NEW; END IF;
  unit_changed := NEW.data->>'unit' IS DISTINCT FROM OLD.data->>'unit';
  old_total := public._inventory_number(OLD.data->'closed',9007199254740991,false)
    + public._inventory_number(OLD.data->'opened',9007199254740991,false);
  new_total := public._inventory_number(NEW.data->'closed',9007199254740991,false)
    + public._inventory_number(NEW.data->'opened',9007199254740991,false);
  due := public._consumption_due_occurrences(rule.start_date,rule.interval_count,rule.interval_unit,as_of);
  IF OLD.data->>'unit' IS NOT DISTINCT FROM rule.stock_unit
    AND (new_total > old_total OR unit_changed) AND due > rule.processed_occurrences THEN
    RAISE EXCEPTION 'Pending automatic consumption; reconcile inventory before replenishing'
      USING ERRCODE = '40001';
  END IF;
  -- Pause immediately on a unit change, even if no occurrence is due. A
  -- change away and back between scheduled runs cannot reactivate a rule.
  IF unit_changed OR NEW.data->>'unit' IS DISTINCT FROM rule.stock_unit THEN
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
