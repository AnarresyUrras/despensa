-- FREEZER-01 (#71): dedicated test project only. Start before session B.
BEGIN;
SET LOCAL lock_timeout = '30s';
SET LOCAL statement_timeout = '55s';
SET LOCAL application_name = 'freezer71-race-a';
DO $$
DECLARE
  actor uuid;
BEGIN
  SELECT created_by INTO STRICT actor FROM public.households
  WHERE id = 'f7100000-0000-4000-8000-000000000001'
    AND name = 'FREEZER-01 fictional concurrency fixture';
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', actor, 'role', 'authenticated')::text, true);
END;
$$;
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  receipt jsonb;
BEGIN
  receipt := public.adjust_inventory_quantity(
    'f7100000-0000-4000-8000-000000000001',
    'f7100000-0000-4000-8000-000000000002',
    'freezer71-race-meal', 'M', 1);
  IF receipt->'replayed' IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'Expected first refill, not a replay';
  END IF;
END;
$$;
RESET ROLE;
-- Keep the household lock held until a real concurrent waiter is observed.
DO $$
DECLARE
  deadline timestamptz := clock_timestamp() + interval '25 seconds';
BEGIN
  LOOP
    PERFORM pg_stat_clear_snapshot();
    IF EXISTS (SELECT 1 FROM pg_stat_activity a
      WHERE a.application_name = 'freezer71-race-b'
        AND pg_backend_pid() = ANY(pg_blocking_pids(a.pid))) THEN
      EXIT;
    END IF;
    IF clock_timestamp() >= deadline THEN
      RAISE EXCEPTION 'No concurrent waiter observed; test inconclusive';
    END IF;
    PERFORM pg_sleep(0.25);
  END LOOP;
END;
$$;
COMMIT;
SELECT 'PASS: A refilled the box while B was blocked' AS result;
