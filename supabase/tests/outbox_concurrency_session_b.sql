-- DB-02 (#7): dedicated test project only.
BEGIN;

SET LOCAL lock_timeout = '30s';
SET LOCAL statement_timeout = '45s';
SET LOCAL application_name = 'db02-concurrency-b';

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
  -- Same operation ID and identical immutable payload.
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
     IS DISTINCT FROM 'true'::jsonb
  THEN
    RAISE EXCEPTION 'Duplicate execution was not recognized';
  END IF;

  RAISE NOTICE 'PASS: Concurrent duplicate replay';

  -- A different operation using the old snapshot
  -- must not overwrite the committed update.
  BEGIN
    PERFORM public.apply_household_mutation(
      'db020000-0000-4000-8000-000000000001',
      'db020000-0000-4000-8000-000000000003',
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
            "name":"Fictional stale update"
          }
        }]
      }'
    );

    RAISE EXCEPTION 'Stale concurrent update accepted';

  EXCEPTION WHEN SQLSTATE 'PT409' THEN
    NULL;
  END;

  RAISE NOTICE 'PASS: Stale concurrent update rejected';
END;
$$;

RESET ROLE;

COMMIT;

SELECT 'PASS: Session B replay and conflict validation'
  AS result;
