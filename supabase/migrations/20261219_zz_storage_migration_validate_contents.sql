BEGIN;
CREATE FUNCTION public._validate_storage_migration_contents(
  p_household_id uuid, p_source jsonb, p_target jsonb
) RETURNS void LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public._validate_storage_migration_rows(p_household_id, p_source, p_target);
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
