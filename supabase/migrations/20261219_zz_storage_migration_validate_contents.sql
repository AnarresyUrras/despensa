BEGIN;
CREATE FUNCTION public._validate_storage_migration_contents(
  p_household_id uuid, p_source jsonb, p_target jsonb
) RETURNS void LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public._validate_storage_migration_rows(p_household_id, p_source, p_target);
  -- Historical purchases remain immutable until the normalized purchase
  -- conversion is explicitly enabled. Retailer proposals must not change
  -- the original expense payload or silently remove any purchase.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_target) AS t(r)
    WHERE t.r->>'kind' = 'retailer'
      AND (
        t.r->>'id' !~ '^retailer-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}
    JOIN jsonb_array_elements(p_target) AS t(r)
      ON s.r->>'id' = t.r->>'id'
    WHERE (
      s.r->>'kind' IN ('log', 'purchase', 'cook', 'freezer_layout', 'plan')
      OR (s.r->>'kind' = 'shopping' AND s.r->'data'->'done' = 'true'::jsonb)
    ) AND s.r->'data' IS DISTINCT FROM t.r->'data'
  ) THEN
    RAISE EXCEPTION 'Protected historical payload changed';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_source) AS s(r)
    JOIN jsonb_array_elements(p_target) AS t(r)
      ON s.r->>'id' = t.r->>'id'
    WHERE s.r->>'kind' = 'meal'
      AND ((s.r->'data') - ARRAY['ingredients','recipeIngredients'])
        IS DISTINCT FROM ((t.r->'data') - ARRAY['ingredients','recipeIngredients'])
  ) THEN
    RAISE EXCEPTION 'Protected meal payload changed';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._validate_storage_migration_contents(uuid,jsonb,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
COMMIT;

        OR jsonb_typeof(t.r->'data'->'name') IS DISTINCT FROM 'string'
        OR btrim(coalesce(t.r->'data'->>'name', '')) = ''
        OR jsonb_typeof(t.r->'data'->'aliases') IS DISTINCT FROM 'array'
        OR (t.r->'data' - ARRAY['id','name','aliases']) <> '{}'::jsonb
      )
  ) THEN
    RAISE EXCEPTION 'Invalid migration retailer payload';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_target) AS t(r)
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN t.r->>'kind' = 'retailer' THEN t.r->'data'->'aliases' ELSE '[]'::jsonb END
    ) AS a(alias)
    WHERE jsonb_typeof(a.alias) IS DISTINCT FROM 'string'
      OR btrim(a.alias #>> '{}') = ''
  ) THEN
    RAISE EXCEPTION 'Invalid migration retailer alias';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_source) AS s(r)
    JOIN jsonb_array_elements(p_target) AS t(r)
      ON s.r->>'id' = t.r->>'id'
    WHERE (
      s.r->>'kind' IN ('log', 'purchase', 'cook', 'freezer_layout', 'plan')
      OR (s.r->>'kind' = 'shopping' AND s.r->'data'->'done' = 'true'::jsonb)
    ) AND s.r->'data' IS DISTINCT FROM t.r->'data'
  ) THEN
    RAISE EXCEPTION 'Protected historical payload changed';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_source) AS s(r)
    JOIN jsonb_array_elements(p_target) AS t(r)
      ON s.r->>'id' = t.r->>'id'
    WHERE s.r->>'kind' = 'meal'
      AND ((s.r->'data') - ARRAY['ingredients','recipeIngredients'])
        IS DISTINCT FROM ((t.r->'data') - ARRAY['ingredients','recipeIngredients'])
  ) THEN
    RAISE EXCEPTION 'Protected meal payload changed';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._validate_storage_migration_contents(uuid,jsonb,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
