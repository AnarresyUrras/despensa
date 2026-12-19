BEGIN;
CREATE OR REPLACE FUNCTION public.delete_inventory_consumption_rule(p_household_id uuid, p_stock_id text, p_expected_revision uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  actor uuid := auth.uid();
  contract public.household_storage_contracts%ROWTYPE;
  owns_marker boolean:=false;
  actual_revision uuid;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id = p_household_id AND m.user_id = actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501'; END IF;
  IF p_expected_revision IS NULL THEN RAISE EXCEPTION 'Expected rule revision required' USING ERRCODE = '22023'; END IF;
  SELECT * INTO contract FROM public.household_storage_contracts WHERE household_id=p_household_id FOR SHARE;
  IF FOUND AND contract.writes_paused THEN RAISE EXCEPTION 'Storage writes paused' USING ERRCODE='PT423'; END IF;
  PERFORM 1 FROM public.households h WHERE h.id = p_household_id FOR NO KEY UPDATE;
  IF contract.version=2 AND NOT public._storage_v2_write_authorized(p_household_id) THEN
    INSERT INTO public.household_storage_v2_transactions VALUES(p_household_id,pg_current_xact_id());
    owns_marker:=true;
  END IF;
  PERFORM 1 FROM public.household_items i WHERE i.household_id = p_household_id AND i.id = p_stock_id AND i.kind = 'stock' FOR UPDATE;
  SELECT r.revision INTO actual_revision FROM public.inventory_consumption_rules r
    WHERE r.household_id = p_household_id AND r.stock_id = p_stock_id FOR UPDATE;
  IF NOT FOUND THEN IF owns_marker THEN
    SET CONSTRAINTS ALL IMMEDIATE;
    DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  END IF; RETURN true; END IF;
  IF actual_revision IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'Consumption rule changed; reload before deleting' USING ERRCODE = '22023';
  END IF;
  PERFORM public._process_inventory_consumption(p_household_id,p_stock_id,
    (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date);
  DELETE FROM public.inventory_consumption_rules r
    WHERE r.household_id = p_household_id AND r.stock_id = p_stock_id;
  IF owns_marker THEN
    SET CONSTRAINTS ALL IMMEDIATE;
    DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  END IF;
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.save_inventory_consumption_rule(p_household_id uuid, p_stock_id text, p_expected_revision uuid, p_rule jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  actor uuid := auth.uid();
  contract public.household_storage_contracts%ROWTYPE;
  owns_marker boolean:=false;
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
  as_of date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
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
  SELECT * INTO contract FROM public.household_storage_contracts WHERE household_id=p_household_id FOR SHARE;
  IF FOUND AND contract.writes_paused THEN RAISE EXCEPTION 'Storage writes paused' USING ERRCODE='PT423'; END IF;
  PERFORM 1 FROM public.households h WHERE h.id = p_household_id FOR NO KEY UPDATE;
  IF contract.version=2 AND NOT public._storage_v2_write_authorized(p_household_id) THEN
    INSERT INTO public.household_storage_v2_transactions VALUES(p_household_id,pg_current_xact_id());
    owns_marker:=true;
  END IF;
  SELECT i.data INTO stock FROM public.household_items i
    WHERE i.household_id = p_household_id AND i.id = p_stock_id AND i.kind = 'stock' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stock item not found' USING ERRCODE = 'P0002'; END IF;
  unit_name := public._storage_v2_consumption_view(p_household_id,stock)->>'unit';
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
    IF owns_marker THEN
    SET CONSTRAINTS ALL IMMEDIATE;
    DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  END IF;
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
  IF owns_marker THEN
    SET CONSTRAINTS ALL IMMEDIATE;
    DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  END IF;
  RETURN to_jsonb(saved);
END;
$function$;
COMMIT;
