-- DOMAIN-01 #70: DISPOSABLE TEST DATABASE ONLY. Never run on production.
-- Start this query in session A, then immediately run session B in another tab.
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '45s';
DO $test$
DECLARE
  cutover_hid constant uuid := '90c01a70-4781-4d98-a535-814230067001';
  legacy_hid constant uuid := '90c01a70-4781-4d98-a535-814230067002';
  receipt jsonb;
  deadline timestamptz;
BEGIN
  receipt := public._apply_domain_migration(cutover_hid,(SELECT package FROM domain01_concurrency_test.fixtures WHERE household_id=cutover_hid));
  IF receipt->'replayed' IS DISTINCT FROM 'false'::jsonb THEN RAISE EXCEPTION 'Fixture already migrated'; END IF;
  UPDATE public.household_items SET data=jsonb_set(data,'{closed}','4')
    WHERE household_id=legacy_hid AND id='rice' AND kind='stock';
  IF NOT FOUND THEN RAISE EXCEPTION 'Legacy fixture missing'; END IF;
  PERFORM pg_advisory_xact_lock(70001,1);
  deadline := clock_timestamp() + interval '25 seconds';
  LOOP
    -- Session B takes this transaction-level lock only after all conflict assertions pass.
    IF NOT pg_try_advisory_lock(70001,2) THEN EXIT; END IF;
    PERFORM pg_advisory_unlock(70001,2);
    IF clock_timestamp() > deadline THEN RAISE EXCEPTION 'Session B did not complete; session A rolled back'; END IF;
    PERFORM pg_sleep(0.1);
  END LOOP;
END;
$test$;
COMMIT;
SELECT 'DOMAIN-01 session A committed both fixture transactions' AS result;
