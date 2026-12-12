-- FREEZER-01 (#71): dedicated test project ONLY. Never run in production.
BEGIN;
SET LOCAL lock_timeout='35s';
SET LOCAL statement_timeout='55s';
SET LOCAL application_name='freezer71-portion-1-b';
DO $$
DECLARE actor uuid;
BEGIN
  SELECT m.user_id INTO STRICT actor
  FROM public.household_members m JOIN public.households h ON h.id=m.household_id
  WHERE h.id='f7100000-0000-4000-8000-000000000101' AND h.name='FREEZER-01 fictional portion concurrency fixture' AND m.role='member';
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
END;
$$;
SET LOCAL ROLE authenticated;
DO $$
DECLARE detail text;
BEGIN
  BEGIN
    PERFORM public.transfer_meal_portions('f7100000-0000-4000-8000-000000000101','f7100000-0000-4000-8000-000000000103','{"id":"race-meal-1","expectedLocations":[{"location":"Large freezer","box":"freezer-box:race-large","medium":8,"small":2}],"source":{"location":"Large freezer","box":"freezer-box:race-large"},"destination":{"location":"Small freezer","box":"freezer-box:race-small"},"medium":1,"small":0}'::jsonb);
    RAISE EXCEPTION 'Stale concurrent transfer accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN
    GET STACKED DIAGNOSTICS detail=MESSAGE_TEXT;
    IF detail IS DISTINCT FROM 'Portion locations changed; reopen the transfer form' THEN
      RAISE EXCEPTION 'Unexpected conflict: %',detail;
    END IF;
  END;
END;
$$;
RESET ROLE;
COMMIT;
SELECT 'PASS: Race 1 stale transfer rejected' AS result;
