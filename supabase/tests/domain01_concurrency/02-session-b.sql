-- DOMAIN-01 #70: DISPOSABLE TEST DATABASE ONLY. Never run on production.
-- Run concurrently with session A. A must be holding its real cutover and legacy-write locks.
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '1200ms';
SET LOCAL statement_timeout = '15s';
DO $test$
DECLARE
  cutover_hid constant uuid := '90c01a70-4781-4d98-a535-814230067001';
  legacy_hid constant uuid := '90c01a70-4781-4d98-a535-814230067002';
BEGIN
  IF pg_try_advisory_xact_lock(70001,1) THEN RAISE EXCEPTION 'Session A is not ready; neither overlap nor concurrency was tested'; END IF;
  BEGIN
    PERFORM public._apply_domain_migration(cutover_hid,(SELECT package FROM domain01_concurrency_test.fixtures WHERE household_id=cutover_hid));
    RAISE EXCEPTION 'Concurrent cutover accepted';
  EXCEPTION WHEN lock_not_available THEN NULL;
  END;
  BEGIN
    INSERT INTO public.household_items(household_id,id,kind,data) VALUES(cutover_hid,'late-cat','cat','{"id":"late-cat","name":"Late write"}');
    RAISE EXCEPTION 'Concurrent legacy insertion accepted';
  EXCEPTION WHEN lock_not_available THEN NULL;
  END;
  BEGIN
    PERFORM public._apply_domain_migration(legacy_hid,(SELECT package FROM domain01_concurrency_test.fixtures WHERE household_id=legacy_hid));
    RAISE EXCEPTION 'Cutover accepted while legacy write holds marker';
  EXCEPTION WHEN lock_not_available THEN NULL;
  END;
  -- Prevent a false pass if session A rolled back or committed before the last assertion.
  IF pg_try_advisory_xact_lock(70001,1) THEN RAISE EXCEPTION 'Session A ended before conflict assertions completed'; END IF;
  PERFORM pg_advisory_xact_lock(70001,2);
  PERFORM pg_sleep(2);
END;
$test$;
ROLLBACK;
SELECT 'DOMAIN-01 session B: three concurrent conflicts rejected' AS result;
