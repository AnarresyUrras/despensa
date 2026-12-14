-- UX-05B (#96): dedicated test project only. Start before session B.
BEGIN;
SET LOCAL lock_timeout = '30s';
SET LOCAL statement_timeout = '55s';
SET LOCAL application_name = 'kitchen96-race-a';
DO $$
DECLARE
  actor uuid;
BEGIN
  SELECT created_by INTO STRICT actor FROM public.households
    WHERE id = '960b0000-0000-4000-8000-000000000001' AND name = 'UX-05B fictional concurrency fixture';
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
END;
$$;
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  receipt jsonb;
  layout jsonb := '{"id":"kitchen-layout:household","walls":[{"id":"wall:race","name":"Wall A","width":10,"height":10,"furniture":[{"id":"item:race","name":"Cabinet A","type":"upper-cabinet","color":"#E3EDDF","x":0,"y":0,"width":4,"height":4,"locationId":"cat:kitchen-race"}]}]}';
BEGIN
  receipt := public.save_kitchen_layout('960b0000-0000-4000-8000-000000000001',
    '960b0000-0000-4000-8000-000000000002',jsonb_build_object('expected',NULL,'next',layout));
  IF receipt->'replayed' IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'Expected first save, not replay';
  END IF;
END;
$$;
RESET ROLE;
-- Do not report a concurrent test as successful unless B really waited on A.
DO $$
DECLARE
  deadline timestamptz := clock_timestamp() + interval '25 seconds';
BEGIN
  LOOP
    PERFORM pg_stat_clear_snapshot();
    IF EXISTS (SELECT 1 FROM pg_stat_activity a WHERE a.application_name = 'kitchen96-race-b'
      AND pg_backend_pid() = ANY(pg_blocking_pids(a.pid))) THEN EXIT; END IF;
    IF clock_timestamp() >= deadline THEN
      RAISE EXCEPTION 'No concurrent waiter observed; test inconclusive';
    END IF;
    PERFORM pg_sleep(0.25);
  END LOOP;
END;
$$;
COMMIT;
SELECT 'PASS: A saved while B was blocked' AS result;
