-- PET-01 (#32): private transactional consumption primitive.
-- No client RPC, trigger or scheduler calls this function in this migration.
-- Activation requires settling pending consumption before stock changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public._process_inventory_consumption(
  p_household_id uuid, p_stock_id text, p_as_of date
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  rule public.inventory_consumption_rules%ROWTYPE;
  stock jsonb;
  due bigint;
  elapsed bigint;
  closed_count numeric;
  opened_count numeric;
  taken numeric := 0;
  taken_open numeric;
  taken_closed numeric;
  remaining numeric;
  movement jsonb := NULL;
  status_name text;
  max_safe constant numeric := 9007199254740991;
BEGIN
  IF p_household_id IS NULL OR btrim(coalesce(p_stock_id,'')) = ''
    OR p_as_of IS NULL OR p_as_of NOT BETWEEN DATE '0001-01-01' AND DATE '9999-12-31' THEN
    RAISE EXCEPTION 'Invalid consumption processing request' USING ERRCODE = '22023';
  END IF;

  -- Follow the existing household -> stock -> rule lock ordering.
  PERFORM 1 FROM public.households h WHERE h.id = p_household_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','missing'); END IF;
  SELECT i.data INTO stock FROM public.household_items i
    WHERE i.household_id = p_household_id AND i.id = p_stock_id AND i.kind = 'stock' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','missing'); END IF;
  SELECT * INTO rule FROM public.inventory_consumption_rules r
    WHERE r.household_id = p_household_id AND r.stock_id = p_stock_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','missing'); END IF;

  due := public._consumption_due_occurrences(rule.start_date,rule.interval_count,rule.interval_unit,p_as_of);
  elapsed := greatest(0,due-rule.processed_occurrences);
  closed_count := public._inventory_number(stock->'closed',max_safe,false);
  opened_count := public._inventory_number(stock->'opened',max_safe,false);
  remaining := closed_count + opened_count;
  IF remaining > max_safe THEN
    RAISE EXCEPTION 'Invalid stock total' USING ERRCODE = '22023';
  END IF;

  IF stock->>'unit' IS DISTINCT FROM rule.stock_unit THEN
    -- Never use a rule expressed in another unit. Require an explicit edit to
    -- re-enable it; do not accrue debt while the unit is incompatible.
    UPDATE public.inventory_consumption_rules r SET
      enabled = false,
      revision = CASE WHEN rule.enabled THEN gen_random_uuid() ELSE rule.revision END,
      processed_occurrences = greatest(rule.processed_occurrences,due),
      updated_at = clock_timestamp()
      WHERE r.household_id = p_household_id AND r.stock_id = p_stock_id
        AND (rule.enabled OR elapsed > 0);
    status_name := 'unit_mismatch';
  ELSIF elapsed = 0 THEN
    status_name := 'not_due';
  ELSE
    IF rule.enabled THEN
      -- Numeric arithmetic avoids overflow when many large occurrences are due.
      -- Consume opened stock before closed stock, without creating negative stock.
      taken := least(remaining,elapsed::numeric * rule.quantity);
      IF taken > 0 THEN
        taken_open := least(opened_count,taken);
        taken_closed := taken-taken_open;
        stock := jsonb_set(jsonb_set(stock,'{opened}',to_jsonb(opened_count-taken_open)),
          '{closed}',to_jsonb(closed_count-taken_closed));
        UPDATE public.household_items i SET data = stock, client = NULL
          WHERE i.household_id = p_household_id AND i.id = p_stock_id AND i.kind = 'stock';
        movement := public._inventory_workflow_movement(p_household_id,
          'consumption:'||gen_random_uuid()::text,stock,'stock',taken,'out','Automatischer Verbrauch');
      END IF;
      status_name := 'processed';
    ELSE
      status_name := 'paused';
    END IF;
    -- Advance even if stock was empty. Cursor and movement commit together;
    -- repeated and concurrent runs cannot deduct the same occurrences again.
    UPDATE public.inventory_consumption_rules r SET
      processed_occurrences = due, updated_at = clock_timestamp()
      WHERE r.household_id = p_household_id AND r.stock_id = p_stock_id;
  END IF;

  RETURN jsonb_build_object('status',status_name,'consumed',taken,
    'remainingStock',remaining-taken,'processedOccurrences',greatest(rule.processed_occurrences,due),
    'needsRestock',stock->>'unit' IS NOT DISTINCT FROM rule.stock_unit
      AND remaining-taken <= rule.minimum_stock,'movement',movement);
END;
$$;

-- Only future explicitly authorized server-side entry points may invoke it.
REVOKE ALL ON FUNCTION public._process_inventory_consumption(uuid,text,date)
  FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
