-- Run after installing the branch consumption guard in a disposable database.
-- The temporary trigger fixture isolates the guard from unrelated write gates.
BEGIN;
CREATE TEMP TABLE guard_fixture (
  household_id uuid NOT NULL,
  id text NOT NULL,
  kind text NOT NULL,
  data jsonb NOT NULL
);
CREATE TRIGGER test_consumption_guard BEFORE UPDATE ON guard_fixture
FOR EACH ROW EXECUTE FUNCTION public._guard_consumption_replenishment();

DO $test$
DECLARE
  target record;
  original_rule jsonb;
  actual_rule jsonb;
  rejected boolean := false;
BEGIN
  SELECT r.household_id, r.stock_id, i.data, r.stock_unit INTO target
  FROM public.inventory_consumption_rules r
  JOIN public.household_items i ON i.household_id=r.household_id AND i.id=r.stock_id
  JOIN public.household_storage_contracts c ON c.household_id=r.household_id
  WHERE r.enabled AND c.version=2 AND i.kind='stock'
  ORDER BY r.household_id,r.stock_id LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Test requires an isolated v2 household with an enabled consumption rule';
  END IF;
  SELECT to_jsonb(r) INTO original_rule FROM public.inventory_consumption_rules r
    WHERE r.household_id=target.household_id AND r.stock_id=target.stock_id;
  INSERT INTO guard_fixture VALUES(target.household_id,target.stock_id,'stock',target.data);
  -- Metadata-only edits must leave the entire rule untouched.
  UPDATE guard_fixture SET data=jsonb_set(data,'{notes}',to_jsonb('Guard test'::text));
  SELECT to_jsonb(r) INTO actual_rule FROM public.inventory_consumption_rules r
    WHERE r.household_id=target.household_id AND r.stock_id=target.stock_id;
  IF actual_rule IS DISTINCT FROM original_rule THEN
    RAISE EXCEPTION 'Metadata edit changed consumption rule';
  END IF;
  -- An enabled rule with outstanding occurrences must reject replenishment.
  IF public._consumption_due_occurrences(
    (original_rule->>'start_date')::date,
    (original_rule->>'interval_count')::integer,
    original_rule->>'interval_unit',
    (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date
  ) <= (original_rule->>'processed_occurrences')::bigint THEN
    RAISE EXCEPTION 'Test fixture requires pending consumption occurrences';
  END IF;
  BEGIN
    UPDATE guard_fixture SET data=jsonb_set(data,'{closed}',to_jsonb((data->>'closed')::numeric+1));
  EXCEPTION WHEN serialization_failure THEN
    rejected := true;
  END;
  IF NOT rejected THEN RAISE EXCEPTION 'Pending consumption did not block replenishment'; END IF;
  SELECT to_jsonb(r) INTO actual_rule FROM public.inventory_consumption_rules r
    WHERE r.household_id=target.household_id AND r.stock_id=target.stock_id;
  IF actual_rule IS DISTINCT FROM original_rule THEN
    RAISE EXCEPTION 'Rejected replenishment changed consumption rule';
  END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: normalized consumption guard regression' AS result;
