-- FREEZER-01 (#71): dedicated test project ONLY. Never run in production.
BEGIN;
SET LOCAL lock_timeout='35s';
SET LOCAL statement_timeout='55s';
SET LOCAL application_name='freezer71-portion-2-a';
DO $$
DECLARE actor uuid;
BEGIN
  SELECT m.user_id INTO STRICT actor
  FROM public.household_members m JOIN public.households h ON h.id=m.household_id
  WHERE h.id='f7100000-0000-4000-8000-000000000101' AND h.name='FREEZER-01 fictional portion concurrency fixture' AND m.role='owner';
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
END;
$$;
SET LOCAL ROLE authenticated;
DO $$
DECLARE receipt jsonb;
BEGIN
  receipt:=public.transfer_meal_portions('f7100000-0000-4000-8000-000000000101','f7100000-0000-4000-8000-000000000104','{"id":"race-meal-2","expectedLocations":[{"location":"Large freezer","box":"freezer-box:race-large","medium":8,"small":2}],"source":{"location":"Large freezer","box":"freezer-box:race-large"},"destination":{"location":"Small freezer","box":"freezer-box:race-small"},"medium":2,"small":1}'::jsonb);
  IF receipt->'replayed' IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'Expected first transfer';
  END IF;
END;
$$;
RESET ROLE;
-- Keep the household lock until an actual blocked session is observed.
DO $$
DECLARE deadline timestamptz:=clock_timestamp()+interval '25 seconds';
BEGIN
  LOOP
    PERFORM pg_stat_clear_snapshot();
    IF EXISTS(SELECT 1 FROM pg_stat_activity a
      WHERE a.application_name='freezer71-portion-2-b'
        AND pg_backend_pid()=ANY(pg_blocking_pids(a.pid))) THEN EXIT; END IF;
    IF clock_timestamp()>=deadline THEN RAISE EXCEPTION 'No concurrent waiter observed; test inconclusive'; END IF;
    PERFORM pg_sleep(0.25);
  END LOOP;
END;
$$;
COMMIT;
SELECT 'PASS: Race 2 transfer committed with concurrent waiter' AS result;
