-- PET-01 (#32): save a product and its optional consumption-rule change atomically.
-- Keep the existing inventory workflow, operation ID, receipt and lock ordering.
-- Deploy before enabling the combined product form.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Invoked only by the inventory workflow after its membership/ledger checks
-- and household/stock locks. Reject stale rule drafts before editing stock.
CREATE FUNCTION public._prepare_product_consumption_change(
  hid uuid, action_name text, payload jsonb
) RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  change jsonb := payload->'consumptionRuleChange';
  previous public.inventory_consumption_rules%ROWTYPE;
  stock_id_value text;
  current_unit text;
  expected_revision uuid;
  as_of date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
BEGIN
  IF NOT (payload ? 'consumptionRuleChange') THEN RETURN; END IF;
  IF jsonb_typeof(change) IS DISTINCT FROM 'object'
    OR NOT (change ?& ARRAY['expectedRevision','expectedUnit','rule'])
    OR change - ARRAY['expectedRevision','expectedUnit','rule'] <> '{}'::jsonb
    OR jsonb_typeof(change->'expectedRevision') NOT IN ('string','null')
    OR jsonb_typeof(change->'expectedUnit') IS DISTINCT FROM 'string'
    OR btrim(coalesce(change->>'expectedUnit','')) = ''
    OR jsonb_typeof(change->'rule') NOT IN ('object','null') THEN
    RAISE EXCEPTION 'Invalid product consumption change' USING ERRCODE = '22023';
  END IF;
  BEGIN
    expected_revision := (change->>'expectedRevision')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'Invalid consumption rule revision' USING ERRCODE = '22023';
  END;

  IF action_name = 'create_stock' THEN
    IF expected_revision IS NOT NULL OR jsonb_typeof(change->'rule') <> 'object'
      OR payload#>>'{stock,unit}' IS DISTINCT FROM change->>'expectedUnit' THEN
      RAISE EXCEPTION 'Invalid new product consumption rule' USING ERRCODE = '22023';
    END IF;
    RETURN;
  END IF;
  IF action_name IS DISTINCT FROM 'edit_inventory_item' OR payload->>'kind' IS DISTINCT FROM 'stock' THEN
    RAISE EXCEPTION 'Consumption rules are only supported for stock product forms' USING ERRCODE = '22023';
  END IF;
  stock_id_value := payload->>'id';
  SELECT i.data->>'unit' INTO current_unit FROM public.household_items i
    WHERE i.household_id = hid AND i.id = stock_id_value AND i.kind = 'stock' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stock item not found' USING ERRCODE = 'P0002'; END IF;
  IF coalesce(payload#>>'{changes,unit}', current_unit) IS DISTINCT FROM change->>'expectedUnit' THEN
    RAISE EXCEPTION 'Stock unit changed; reload before editing' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO previous FROM public.inventory_consumption_rules r
    WHERE r.household_id = hid AND r.stock_id = stock_id_value FOR UPDATE;
  IF previous.revision IS DISTINCT FROM expected_revision THEN
    RAISE EXCEPTION 'Consumption rule changed; reload before editing' USING ERRCODE = '22023';
  END IF;
  IF change->'rule' = 'null'::jsonb AND expected_revision IS NULL THEN
    RAISE EXCEPTION 'No consumption rule to delete' USING ERRCODE = '22023';
  END IF;
  -- Do not let a rule edit settle historical consumption against manually
  -- edited quantities. Catch-up must commit first, then the user can reopen
  -- the product form with the authoritative quantities.
  IF previous.enabled AND previous.stock_unit IS NOT DISTINCT FROM current_unit
    AND public._consumption_due_occurrences(previous.start_date,previous.interval_count,
      previous.interval_unit,as_of) > previous.processed_occurrences THEN
    RAISE EXCEPTION 'Pending automatic consumption; reconcile inventory before editing the product rule'
      USING ERRCODE = '40001';
  END IF;
END;
$$;

-- The old revision was validated before the stock update, under the same
-- transaction locks. The stock guard can legitimately pause/revise the rule
-- during an explicit unit change, so use the resulting revision here.
CREATE FUNCTION public._finish_product_consumption_change(
  hid uuid, action_name text, payload jsonb
) RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  change jsonb := payload->'consumptionRuleChange';
  stock_id_value text;
  actual_unit text;
  actual_revision uuid;
BEGIN
  IF NOT (payload ? 'consumptionRuleChange') THEN RETURN; END IF;
  stock_id_value := CASE WHEN action_name = 'create_stock' THEN payload#>>'{stock,id}' ELSE payload->>'id' END;
  SELECT i.data->>'unit' INTO actual_unit FROM public.household_items i
    WHERE i.household_id = hid AND i.id = stock_id_value AND i.kind = 'stock' FOR UPDATE;
  IF NOT FOUND OR actual_unit IS DISTINCT FROM change->>'expectedUnit' THEN
    RAISE EXCEPTION 'Stock unit changed; reload before editing' USING ERRCODE = '22023';
  END IF;
  SELECT r.revision INTO actual_revision FROM public.inventory_consumption_rules r
    WHERE r.household_id = hid AND r.stock_id = stock_id_value FOR UPDATE;
  IF change->'rule' = 'null'::jsonb THEN
    IF actual_revision IS NULL THEN RAISE EXCEPTION 'Consumption rule missing' USING ERRCODE = '22023'; END IF;
    PERFORM public.delete_inventory_consumption_rule(hid,stock_id_value,actual_revision);
  ELSE
    PERFORM public.save_inventory_consumption_rule_checked(hid,stock_id_value,actual_unit,actual_revision,change->'rule');
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._prepare_product_consumption_change(uuid,text,jsonb),
  public._finish_product_consumption_change(uuid,text,jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Modify narrowly scoped anchors in the installed workflow rather than
-- replacing its definition (which also contains independent recipe changes).
-- Replay returns before either hook. Failure in the finish hook rolls back
-- the stock write, movement and operation receipt together.
DO $migration$
DECLARE
  workflow regprocedure := 'public._apply_inventory_workflow(uuid,uuid,text,jsonb)'::regprocedure;
  definition text := pg_get_functiondef(workflow);
  before_anchor constant text := $anchor$  IF action_name='transfer_meal_portions' THEN
    target_id := payload->>'id';$anchor$;
  after_anchor constant text := '  -- Multiple recipe ingredients may refer to the same stock record.';
  receipt_anchor constant text := '  UPDATE public.inventory_operations o SET result=result_data WHERE o.household_id=hid AND o.operation_id=op_id;';
  save_rule regprocedure := 'public.save_inventory_consumption_rule(uuid,text,uuid,jsonb)'::regprocedure;
  save_definition text := pg_get_functiondef(save_rule);
  date_anchor constant text := 'as_of date := (clock_timestamp() AT TIME ZONE ''Europe/Berlin'')::date;';
BEGIN
  IF length(definition) - length(replace(definition,before_anchor,'')) <> length(before_anchor)
    OR length(definition) - length(replace(definition,after_anchor,'')) <> length(after_anchor)
    OR length(definition) - length(replace(definition,receipt_anchor,'')) <> length(receipt_anchor)
    OR strpos(definition,'public._prepare_product_consumption_change(') > 0
    OR strpos(definition,'public._finish_product_consumption_change(') > 0
    OR length(save_definition) - length(replace(save_definition,date_anchor,'')) <> length(date_anchor) THEN
    RAISE EXCEPTION 'Unexpected inventory or consumption workflow version; review before migration';
  END IF;
  -- One server-owned date per SQL statement, including the stock guard,
  -- preflight and rule save. Prevent a midnight rollover between these steps.
  EXECUTE replace(save_definition,date_anchor,
    'as_of date := (statement_timestamp() AT TIME ZONE ''Europe/Berlin'')::date;');
  definition := replace(replace(definition,before_anchor,
    '  PERFORM public._prepare_product_consumption_change(hid,action_name,payload);' || E'\n\n' || before_anchor),
    after_anchor,'  PERFORM public._finish_product_consumption_change(hid,action_name,payload);' || E'\n\n' || after_anchor);
  EXECUTE replace(definition,receipt_anchor,$receipt$  IF payload ? 'consumptionRuleChange' THEN
    result_data := result_data || jsonb_build_object('consumptionRuleApplied',true);
  END IF;
$receipt$ || receipt_anchor);
END;
$migration$;
COMMIT;
