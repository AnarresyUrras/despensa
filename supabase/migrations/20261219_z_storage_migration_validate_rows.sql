BEGIN;
CREATE FUNCTION public._validate_storage_migration_rows(
  p_household_id uuid, p_source jsonb, p_target jsonb
) RETURNS void LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF jsonb_typeof(p_source) IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_target) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid migration row arrays';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_source || p_target) AS x(r)
    WHERE jsonb_typeof(r) IS DISTINCT FROM 'object'
      OR r->>'household_id' IS DISTINCT FROM p_household_id::text
      OR coalesce(r->>'id', '') = ''
      OR jsonb_typeof(r->'data') IS DISTINCT FROM 'object'
      OR r->'data'->>'id' IS DISTINCT FROM r->>'id'
      OR coalesce(r->>'kind', '') = ''
  ) THEN
    RAISE EXCEPTION 'Invalid migration row identity';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_source) AS x(r)
    GROUP BY r->>'id' HAVING count(*) > 1
  ) OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_target) AS x(r)
    GROUP BY r->>'id' HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate migration row identity';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_source) AS s(r)
    LEFT JOIN jsonb_array_elements(p_target) AS t(r)
      ON s.r->>'id' = t.r->>'id'
    WHERE (s.r->>'kind' NOT IN ('cat', 'catalog')
      AND (t.r IS NULL OR t.r->>'kind' IS DISTINCT FROM s.r->>'kind'))
      OR (s.r->>'kind' IN ('cat', 'catalog') AND t.r IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'Unexpected source row retirement or kind change';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_target) AS t(r)
    LEFT JOIN jsonb_array_elements(p_source) AS s(r)
      ON s.r->>'id' = t.r->>'id'
    WHERE s.r IS NULL AND t.r->>'kind' NOT IN ('location', 'product', 'category', 'retailer')
  ) THEN
    RAISE EXCEPTION 'Unexpected new row kind';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._validate_storage_migration_rows(uuid,jsonb,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
