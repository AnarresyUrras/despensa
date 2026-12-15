-- PET-01 (#32): rule persistence and calendar contract. No scheduled execution yet.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.inventory_consumption_rules (
  household_id uuid NOT NULL,
  stock_id text NOT NULL,
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  start_date date NOT NULL CHECK (start_date BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
  quantity bigint NOT NULL CHECK (quantity BETWEEN 1 AND 9007199254740991),
  interval_count bigint NOT NULL CHECK (interval_count BETWEEN 1 AND 9007199254740991),
  interval_unit text NOT NULL CHECK (interval_unit IN ('day','week','month')),
  minimum_stock bigint NOT NULL CHECK (minimum_stock BETWEEN 0 AND 9007199254740991),
  stock_unit text NOT NULL CHECK (btrim(stock_unit) <> ''),
  enabled boolean NOT NULL,
  notifications_enabled boolean NOT NULL,
  processed_occurrences bigint NOT NULL CHECK (processed_occurrences >= 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (household_id, stock_id),
  FOREIGN KEY (household_id, stock_id) REFERENCES public.household_items(household_id,id) ON DELETE CASCADE
);
ALTER TABLE public.inventory_consumption_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inventory_consumption_rules FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.inventory_consumption_rules TO authenticated;
CREATE POLICY consumption_rules_read ON public.inventory_consumption_rules
  FOR SELECT TO authenticated USING (EXISTS (
    SELECT 1 FROM public.household_members m
    WHERE m.household_id = inventory_consumption_rules.household_id AND m.user_id = auth.uid()
  ));

-- Same calendar semantics as consumptionRules.js; occurrence zero is the anchor.
CREATE FUNCTION public._consumption_due_occurrences(anchor date, cadence bigint, cadence_unit text, as_of date)
RETURNS bigint LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  month_count bigint;
  occurrences bigint;
  target_date date;
BEGIN
  IF anchor NOT BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'
    OR as_of NOT BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'
    OR cadence NOT BETWEEN 1 AND 9007199254740991
    OR cadence_unit NOT IN ('day','week','month') THEN
    RAISE EXCEPTION 'Invalid consumption schedule' USING ERRCODE = '22023';
  END IF;
  IF as_of < anchor THEN RETURN 0; END IF;
  IF cadence_unit = 'day' THEN RETURN (as_of - anchor)::bigint / cadence; END IF;
  IF cadence_unit = 'week' THEN RETURN (as_of - anchor)::bigint / 7 / cadence; END IF;
  month_count := (extract(year FROM as_of)::bigint - extract(year FROM anchor)::bigint) * 12
    + extract(month FROM as_of)::bigint - extract(month FROM anchor)::bigint;
  occurrences := month_count / cadence;
  -- Date plus calendar months clamps to the last day of the target month.
  -- The offset is bounded by the date difference, not by arbitrary input.
  target_date := (anchor + make_interval(months => (occurrences * cadence)::integer))::date;
  RETURN occurrences - CASE WHEN target_date > as_of THEN 1 ELSE 0 END;
END;
$$;

-- Only configuration is exposed here. Before enabling automatic deductions,
-- configuration changes must settle pending occurrences using the same locks.
CREATE FUNCTION public.save_inventory_consumption_rule(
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

CREATE FUNCTION public.delete_inventory_consumption_rule(
  p_household_id uuid, p_stock_id text, p_expected_revision uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE actor uuid := auth.uid();
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id = p_household_id AND m.user_id = actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501'; END IF;
  IF p_expected_revision IS NULL THEN RAISE EXCEPTION 'Expected rule revision required' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.households h WHERE h.id = p_household_id FOR NO KEY UPDATE;
  PERFORM 1 FROM public.household_items i WHERE i.household_id = p_household_id AND i.id = p_stock_id AND i.kind = 'stock' FOR UPDATE;
  DELETE FROM public.inventory_consumption_rules r
    WHERE r.household_id = p_household_id AND r.stock_id = p_stock_id AND r.revision = p_expected_revision;
  IF NOT FOUND AND EXISTS (SELECT 1 FROM public.inventory_consumption_rules r
      WHERE r.household_id = p_household_id AND r.stock_id = p_stock_id) THEN
    RAISE EXCEPTION 'Consumption rule changed; reload before deleting' USING ERRCODE = '22023';
  END IF;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public._consumption_due_occurrences(date,bigint,text,date) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.save_inventory_consumption_rule(uuid,text,uuid,jsonb),
  public.delete_inventory_consumption_rule(uuid,text,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_inventory_consumption_rule(uuid,text,uuid,jsonb),
  public.delete_inventory_consumption_rule(uuid,text,uuid) TO authenticated;
COMMIT;
