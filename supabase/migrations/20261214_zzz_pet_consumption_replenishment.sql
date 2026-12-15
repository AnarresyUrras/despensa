-- PET-01 (#32): settle existing rules before editing and prevent historical
-- consumption from using newly added stock. No scheduler is installed here.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Authenticated catch-up with a server-owned date; callers cannot advance a
-- cursor into the future. Same lock order as existing inventory workflows.
CREATE FUNCTION public.reconcile_inventory_consumption(p_household_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  target record;
  result_rows jsonb := '[]'::jsonb;
  as_of date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members m
    WHERE m.household_id = p_household_id AND m.user_id = actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM public.households h WHERE h.id = p_household_id FOR NO KEY UPDATE;
  FOR target IN SELECT r.stock_id FROM public.inventory_consumption_rules r
    WHERE r.household_id = p_household_id ORDER BY r.stock_id
  LOOP
    result_rows := result_rows || jsonb_build_array(
      public._process_inventory_consumption(p_household_id,target.stock_id,as_of)
      || jsonb_build_object('stockId',target.stock_id));
  END LOOP;
  RETURN result_rows;
END;
$$;
REVOKE ALL ON FUNCTION public.reconcile_inventory_consumption(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_inventory_consumption(uuid) TO authenticated;

-- A BEFORE trigger must not recursively update its own stock row. Nor may it
-- rewrite quantities behind existing RPCs, whose receipts are derived from
-- their inputs. Instead, reject replenishment until catch-up has committed.
-- The client must reconcile, refresh and then submit/retry the stock operation.
-- This guard also covers purchases, receipts and other existing write paths.
CREATE FUNCTION public._guard_consumption_replenishment()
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
REVOKE ALL ON FUNCTION public._guard_consumption_replenishment()
  FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER zz_pet_consumption_stock_guard
  BEFORE UPDATE ON public.household_items FOR EACH ROW
  EXECUTE FUNCTION public._guard_consumption_replenishment();

CREATE OR REPLACE FUNCTION public.save_inventory_consumption_rule(
  p_household_id uuid, p_stock_id text, p_expected_revision uuid, p_rule jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  stock jsonb;
  previous public.inventory_consumption_rules%ROWTYPE;
  saved public.inventory_consumption_rules%ROWTYPE;
  anchor date;
  amount bigint;
  cadence bigint;
  cadence_unit text;
  threshold bigint;
  unit_name text;
  enabled_flag boolean;
  notification_flag boolean;
  as_of date := (clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id = p_household_id AND m.user_id = actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p_rule) IS DISTINCT FROM 'object' OR btrim(coalesce(p_stock_id,'')) = '' THEN
    RAISE EXCEPTION 'Invalid consumption rule' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_rule->'startDate') IS DISTINCT FROM 'string'
    OR coalesce(p_rule->>'startDate','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    OR jsonb_typeof(p_rule->'enabled') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(p_rule->'notificationsEnabled') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(p_rule->'intervalUnit') IS DISTINCT FROM 'string'
    OR coalesce(p_rule->>'intervalUnit','') NOT IN ('day','week','month') THEN
    RAISE EXCEPTION 'Invalid consumption rule' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_rule) AS keys(k)
    WHERE k NOT IN ('startDate','quantity','interval','intervalUnit','minimumStock','enabled','notificationsEnabled')) THEN
    RAISE EXCEPTION 'Unknown consumption rule field' USING ERRCODE = '22023';
  END IF;
  BEGIN
    anchor := (p_rule->>'startDate')::date;
  EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'Invalid consumption start date' USING ERRCODE = '22023';
  END;
  IF to_char(anchor,'YYYY-MM-DD') <> p_rule->>'startDate' OR anchor NOT BETWEEN DATE '0001-01-01' AND DATE '9999-12-31' THEN
    RAISE EXCEPTION 'Invalid consumption start date' USING ERRCODE = '22023';
  END IF;
  amount := public._inventory_number(p_rule->'quantity',9007199254740991,true)::bigint;
  cadence := public._inventory_number(p_rule->'interval',9007199254740991,true)::bigint;
  threshold := public._inventory_number(p_rule->'minimumStock',9007199254740991,true)::bigint;
  IF amount = 0 OR cadence = 0 THEN RAISE EXCEPTION 'Invalid consumption quantity or interval' USING ERRCODE = '22023'; END IF;
  cadence_unit := p_rule->>'intervalUnit';
  enabled_flag := (p_rule->>'enabled')::boolean;
  notification_flag := (p_rule->>'notificationsEnabled')::boolean;

  -- Same ordering as inventory workflows: household, stock, then rule.
  PERFORM 1 FROM public.households h WHERE h.id = p_household_id FOR NO KEY UPDATE;
  SELECT i.data INTO stock FROM public.household_items i
    WHERE i.household_id = p_household_id AND i.id = p_stock_id AND i.kind = 'stock' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stock item not found' USING ERRCODE = 'P0002'; END IF;
  unit_name := stock->>'unit';
  IF btrim(coalesce(unit_name,'')) = '' THEN RAISE EXCEPTION 'Stock unit required' USING ERRCODE = '22023'; END IF;
  SELECT * INTO previous FROM public.inventory_consumption_rules r
    WHERE r.household_id = p_household_id AND r.stock_id = p_stock_id FOR UPDATE;
  IF previous.revision IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'Consumption rule changed; reload before editing' USING ERRCODE = '22023';
  END IF;
  -- Settle the old schedule before changing it, pausing, or rebasing the cursor.
  -- The expected revision was checked before settlement under the same locks.
  IF previous.revision IS NOT NULL THEN
    PERFORM public._process_inventory_consumption(p_household_id,p_stock_id,as_of);
    SELECT * INTO STRICT previous FROM public.inventory_consumption_rules r
      WHERE r.household_id = p_household_id AND r.stock_id = p_stock_id;
  END IF;
  IF previous.revision IS NOT NULL AND previous.start_date = anchor AND previous.quantity = amount
    AND previous.interval_count = cadence AND previous.interval_unit = cadence_unit
    AND previous.minimum_stock = threshold AND previous.stock_unit = unit_name
    AND previous.enabled = enabled_flag AND previous.notifications_enabled = notification_flag THEN
    RETURN to_jsonb(previous);
  END IF;
  -- First save never deducts historical stock. Preserve the existing cursor on
  -- a threshold-only edit. Schedule/unit/enable changes establish a new baseline.
  INSERT INTO public.inventory_consumption_rules AS r (
    household_id, stock_id, start_date, quantity, interval_count, interval_unit,
    minimum_stock, stock_unit, enabled, notifications_enabled, processed_occurrences
  ) VALUES (
    p_household_id, p_stock_id, anchor, amount, cadence, cadence_unit,
    threshold, unit_name, enabled_flag, notification_flag,
    public._consumption_due_occurrences(anchor,cadence,cadence_unit,as_of)
  ) ON CONFLICT (household_id, stock_id) DO UPDATE SET
    revision = gen_random_uuid(), start_date = excluded.start_date, quantity = excluded.quantity,
    interval_count = excluded.interval_count, interval_unit = excluded.interval_unit,
    minimum_stock = excluded.minimum_stock, stock_unit = excluded.stock_unit,
    enabled = excluded.enabled, notifications_enabled = excluded.notifications_enabled,
    processed_occurrences = CASE
      WHEN r.start_date = excluded.start_date AND r.quantity = excluded.quantity
        AND r.interval_count = excluded.interval_count AND r.interval_unit = excluded.interval_unit
        AND r.stock_unit = excluded.stock_unit AND r.enabled = excluded.enabled
      THEN r.processed_occurrences ELSE excluded.processed_occurrences END,
    updated_at = clock_timestamp()
  RETURNING * INTO saved;
  RETURN to_jsonb(saved);
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_inventory_consumption_rule(
  p_household_id uuid, p_stock_id text, p_expected_revision uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  actual_revision uuid;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id = p_household_id AND m.user_id = actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501'; END IF;
  IF p_expected_revision IS NULL THEN RAISE EXCEPTION 'Expected rule revision required' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.households h WHERE h.id = p_household_id FOR NO KEY UPDATE;
  PERFORM 1 FROM public.household_items i WHERE i.household_id = p_household_id AND i.id = p_stock_id AND i.kind = 'stock' FOR UPDATE;
  SELECT r.revision INTO actual_revision FROM public.inventory_consumption_rules r
    WHERE r.household_id = p_household_id AND r.stock_id = p_stock_id FOR UPDATE;
  IF NOT FOUND THEN RETURN true; END IF;
  IF actual_revision IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'Consumption rule changed; reload before deleting' USING ERRCODE = '22023';
  END IF;
  PERFORM public._process_inventory_consumption(p_household_id,p_stock_id,
    (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date);
  DELETE FROM public.inventory_consumption_rules r
    WHERE r.household_id = p_household_id AND r.stock_id = p_stock_id;
  RETURN true;
END;
$$;

COMMIT;
