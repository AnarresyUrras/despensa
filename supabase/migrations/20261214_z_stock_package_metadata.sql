-- RECIPE-03 (#128): stock package metadata validation.
-- Additive migration. Existing household records are not rewritten.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public._validate_stock_package_metadata(
  details jsonb
)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  package_size numeric;
  package_unit text;
  opened_count numeric;
  remaining numeric;
  estimated boolean := false;
  has_size boolean;
  has_unit boolean;
  has_remaining boolean;
BEGIN
  IF jsonb_typeof(details) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid stock metadata'
      USING ERRCODE = '22023';
  END IF;

  has_size := coalesce(
    details->'packSize' <> 'null'::jsonb, false
  );

  has_unit := coalesce(
    details->'packUnit' <> 'null'::jsonb, false
  );

  has_remaining := coalesce(
    details->'openedRemaining' <> 'null'::jsonb, false
  );

  IF has_size IS DISTINCT FROM has_unit THEN
    RAISE EXCEPTION 'Incomplete package metadata'
      USING ERRCODE = '22023';
  END IF;

  IF details ? 'remainingEstimated' THEN
    IF jsonb_typeof(details->'remainingEstimated')
       IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'Invalid remaining estimate flag'
        USING ERRCODE = '22023';
    END IF;

    estimated :=
      (details->>'remainingEstimated')::boolean;
  END IF;

  IF estimated AND NOT has_remaining THEN
    RAISE EXCEPTION 'Estimated quantity is missing'
      USING ERRCODE = '22023';
  END IF;

  IF NOT has_size THEN
    IF has_remaining THEN
      RAISE EXCEPTION 'Remaining quantity requires package size'
        USING ERRCODE = '22023';
    END IF;

    RETURN;
  END IF;

  IF jsonb_typeof(details->'packSize')
       IS DISTINCT FROM 'number'
     OR jsonb_typeof(details->'packUnit')
       IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'Invalid package metadata types'
      USING ERRCODE = '22023';
  END IF;

  package_size := (details->>'packSize')::numeric;
  package_unit := details->>'packUnit';

  IF package_size <= 0
     OR package_size > 9007199254740991
     OR package_unit NOT IN ('g','ml','Stk') THEN
    RAISE EXCEPTION 'Invalid package size or unit'
      USING ERRCODE = '22023';
  END IF;

  IF package_unit = 'Stk'
     AND trunc(package_size) <> package_size THEN
    RAISE EXCEPTION 'Piece count must be an integer'
      USING ERRCODE = '22023';
  END IF;

  PERFORM public._inventory_number(
    details->'closed',
    9007199254740991,
    true
  );

  opened_count := public._inventory_number(
    details->'opened',
    9007199254740991,
    true
  );

  IF has_remaining THEN
    IF jsonb_typeof(details->'openedRemaining')
       IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'Invalid remaining quantity type'
        USING ERRCODE = '22023';
    END IF;

    remaining :=
      (details->>'openedRemaining')::numeric;

    IF opened_count = 0
       OR remaining < 0
       OR remaining > package_size * opened_count
       OR remaining > 9007199254740991 THEN
      RAISE EXCEPTION 'Invalid remaining quantity'
        USING ERRCODE = '22023';
    END IF;

    IF package_unit = 'Stk'
       AND trunc(remaining) <> remaining THEN
      RAISE EXCEPTION 'Remaining pieces must be integers'
        USING ERRCODE = '22023';
    END IF;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION
  public._validate_stock_package_metadata(jsonb)
FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
