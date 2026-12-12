-- FREEZER-01 (#71): dedicated test project ONLY. Never run in production.
BEGIN;
SET LOCAL lock_timeout='35s';
SET LOCAL statement_timeout='55s';
SET LOCAL application_name='freezer71-portion-2-b';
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
DECLARE receipt jsonb;
BEGIN
  receipt:=public.adjust_inventory_quantity('f7100000-0000-4000-8000-000000000101','f7100000-0000-4000-8000-000000000105','race-meal-2','M',-1);
  IF receipt->'replayed' IS DISTINCT FROM 'false'::jsonb
    OR receipt#>'{item,portions}' IS DISTINCT FROM '9'::jsonb
    OR receipt#>'{item,portionLocations,1,medium}' IS DISTINCT FROM '1'::jsonb
    OR receipt#>>'{movement,location}' IS DISTINCT FROM 'Small freezer' THEN
    RAISE EXCEPTION 'Consumption did not use the committed preferred location';
  END IF;
END;
$$;
RESET ROLE;
COMMIT;
SELECT 'PASS: Race 2 consumed from preferred freezer' AS result;
