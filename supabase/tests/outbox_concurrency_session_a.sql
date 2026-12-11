-- DB-02 (#7): dedicated test project only.
BEGIN;

SET LOCAL lock_timeout = '30s';
SET LOCAL statement_timeout = '45s';
SET LOCAL application_name = 'db02-concurrency-a';

DO $$
DECLARE
  actor uuid;
BEGIN
  SELECT created_by INTO STRICT actor
  FROM public.households
  WHERE id = 'db020000-0000-4000-8000-000000000001'
    AND name = 'DB02 fictional concurrency fixture';

  PERFORM set_config(
    'request.jwt.claim.sub', actor::text, true
  );

  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'sub', actor,
      'role', 'authenticated'
    )::text,
    true
  );
END;
$$;

SET LOCAL ROLE authenticated;

DO $$
DECLARE
  receipt jsonb;
BEGIN
  receipt := public.apply_household_mutation(
    'db020000-0000-4000-8000-000000000001',
    'db020000-0000-4000-8000-000000000002',
    '{
      "changes":[{
        "id":"category-a",
        "kind":"cat",
        "expected":{
          "id":"category-a",
          "name":"Fictional original"
        },
        "next":{
          "id":"category-a",
          "name":"Fictional updated"
        }
      }]
    }'
  );

  IF receipt->'replayed'
     IS DISTINCT FROM 'false'::jsonb
  THEN
    RAISE EXCEPTION 'Session A was not the first execution';
  END IF;
END;
$$;

RESET ROLE;

-- Give session B time to submit the duplicate request.
SELECT pg_sleep(15);

-- Verify actual contention rather than assuming that
-- running the scripts in two tabs proves concurrency.
DO $$
BEGIN
  PERFORM pg_stat_clear_snapshot();

  IF NOT EXISTS (
    SELECT 1
    FROM pg_stat_activity a
    WHERE a.application_name = 'db02-concurrency-b'
      AND pg_backend_pid() = ANY(pg_blocking_pids(a.pid))
  ) THEN
    RAISE EXCEPTION
      'Concurrent request not observed; timing test inconclusive';
  END IF;
END;
$$;

COMMIT;

SELECT 'PASS: Session A committed with concurrent waiter'
  AS result;
