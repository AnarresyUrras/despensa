BEGIN;
CREATE FUNCTION public._validate_storage_migration_contents(
  p_household_id uuid, p_source jsonb, p_target jsonb
) RETURNS void LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public._validate_storage_migration_rows(p_household_id, p_source, p_target);
  -- Validate converted expense-only records against their exact source.
  -- Unchanged legacy purchases remain supported during staging.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_source) AS s(r)
    JOIN jsonb_array_elements(p_target) AS t(r)
      ON s.r->>'id' = t.r->>'id'
    CROSS JOIN LATERAL (SELECT s.r->'data' AS old, t.r->'data' AS new) AS d
    WHERE s.r->>'kind' = 'purchase' AND d.old IS DISTINCT FROM d.new
      AND CASE
        WHEN jsonb_typeof(d.old->'price') IS DISTINCT FROM 'number' THEN true
        ELSE (
          d.old->'qty' IS DISTINCT FROM '1'::jsonb
          OR d.old->'usual' IS DISTINCT FROM '0'::jsonb
          OR d.old->'saving' IS DISTINCT FROM '0'::jsonb
          OR jsonb_typeof(d.old->'name') IS DISTINCT FROM 'string'
          OR jsonb_typeof(d.old->'shop') IS DISTINCT FROM 'string'
          OR jsonb_typeof(d.old->'date') IS DISTINCT FROM 'string'
          OR btrim(d.old->>'date') = ''
          OR (d.old->>'price')::numeric < 0
          OR (d.old->>'price')::numeric * 100 > 9007199254740991
          OR trunc((d.old->>'price')::numeric * 100) <> (d.old->>'price')::numeric * 100
          OR d.new - 'retailerId' IS DISTINCT FROM jsonb_build_object(
            'id', d.old->'id', 'date', d.old->'date', 'store', d.old->'shop',
            'description', d.old->'name', 'currency', 'EUR',
            'totalCents', (d.old->>'price')::numeric * 100, 'lines', '[]'::jsonb
          )
          OR NOT (d.new ? 'retailerId')
          OR (d.old - ARRAY['id','date','shop','name','qty','usual','saving','price']) <> '{}'::jsonb
        )
      END
  ) THEN
    RAISE EXCEPTION 'Invalid historical expense conversion';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_target) AS t(r)
    WHERE t.r->>'kind' = 'retailer'
      AND (
        t.r->>'id' !~ '^retailer-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}
    JOIN jsonb_array_elements(p_target) AS t(r)
      ON s.r->>'id' = t.r->>'id'
    WHERE (
      s.r->>'kind' IN ('log', 'cook', 'freezer_layout', 'plan')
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
  -- Converted expenses must reference a retailer in this same target
  -- snapshot, and the original store spelling must be retained as an alias.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_source) AS s(r)
    JOIN jsonb_array_elements(p_target) AS t(r)
      ON s.r->>'id' = t.r->>'id'
    WHERE s.r->>'kind' = 'purchase'
      AND s.r->'data' IS DISTINCT FROM t.r->'data'
      AND CASE
        WHEN lower(btrim(s.r->'data'->>'shop')) IN ('', 'andere')
          THEN t.r->'data'->'retailerId' IS DISTINCT FROM 'null'::jsonb
        ELSE NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(p_target) AS retailer(r)
          WHERE retailer.r->>'kind' = 'retailer'
            AND retailer.r->>'id' = t.r->'data'->>'retailerId'
            AND retailer.r->'data'->'aliases' @> jsonb_build_array(s.r->'data'->'shop')
        )
      END
  ) THEN
    RAISE EXCEPTION 'Invalid historical expense retailer reference';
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
