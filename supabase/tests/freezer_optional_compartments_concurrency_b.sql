-- FREEZER-02 (#91): dedicated test project only.
-- Reuse FREEZER-01 layout concurrency setup, session A and verification/cleanup.
-- Start while session A is waiting. Keep the same application_name for detection.
BEGIN;
SET LOCAL lock_timeout = '35s';
SET LOCAL statement_timeout = '55s';
SET LOCAL application_name = 'freezer71-race-b';
DO $$
DECLARE
  actor uuid;
BEGIN
  SELECT m.user_id INTO STRICT actor
  FROM public.household_members m JOIN public.households h ON h.id = m.household_id
  WHERE h.id = 'f7100000-0000-4000-8000-000000000001'
    AND h.name = 'FREEZER-01 fictional concurrency fixture' AND m.role = 'member';
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', actor, 'role', 'authenticated')::text, true);
END;
$$;
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  hid constant uuid := 'f7100000-0000-4000-8000-000000000001';
  original jsonb;
  detail text;
BEGIN
  SELECT data INTO STRICT original FROM public.household_items
  WHERE household_id = hid AND id = 'freezer-layout:race';
  BEGIN
    PERFORM public.apply_household_mutation(hid,
      'f7100000-0000-4000-8000-000000000003',
      jsonb_build_object('changes', jsonb_build_array(jsonb_build_object(
        'id', 'freezer-layout:race', 'kind', 'freezer_layout',
        'expected', original, 'next', jsonb_set(original,'{compartments}','[]'::jsonb)))));
    RAISE EXCEPTION 'Occupied compartment deactivation accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN
    GET STACKED DIAGNOSTICS detail = MESSAGE_TEXT;
    IF detail IS DISTINCT FROM 'An occupied freezer compartment cannot be removed' THEN
      RAISE EXCEPTION 'Unexpected conflict: %', detail;
    END IF;
  END;
END;
$$;
RESET ROLE;
COMMIT;
SELECT 'PASS: B rejected deactivation of the newly occupied box' AS result;
