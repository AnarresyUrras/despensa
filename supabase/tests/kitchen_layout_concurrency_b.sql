-- UX-05B (#96): dedicated test project only. Start while A is running.
BEGIN;
SET LOCAL lock_timeout = '35s';
SET LOCAL statement_timeout = '55s';
SET LOCAL application_name = 'kitchen96-race-b';
DO $$
DECLARE
  actor uuid;
BEGIN
  SELECT m.user_id INTO STRICT actor FROM public.household_members m
    JOIN public.households h ON h.id = m.household_id
    WHERE h.id = '960b0000-0000-4000-8000-000000000001'
      AND h.name = 'UX-05B fictional concurrency fixture' AND m.role = 'member';
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
END;
$$;
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  hid constant uuid := '960b0000-0000-4000-8000-000000000001';
  detail text;
  layout jsonb := '{"id":"kitchen-layout:household","walls":[{"id":"wall:race","name":"Wall B","width":10,"height":10,"furniture":[]}]}';
BEGIN
  -- B opened an empty kitchen before A committed. Its expected value is null.
  BEGIN
    PERFORM public.save_kitchen_layout(hid,'960b0000-0000-4000-8000-000000000003',
      jsonb_build_object('expected',NULL,'next',layout));
    RAISE EXCEPTION 'Concurrent stale save accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN
    GET STACKED DIAGNOSTICS detail = MESSAGE_TEXT;
    IF detail IS DISTINCT FROM 'Kitchen layout changed; reopen the editor' THEN
      RAISE EXCEPTION 'Unexpected conflict: %',detail;
    END IF;
  END;
END;
$$;
RESET ROLE;
COMMIT;
SELECT 'PASS: B rejected stale kitchen save' AS result;
