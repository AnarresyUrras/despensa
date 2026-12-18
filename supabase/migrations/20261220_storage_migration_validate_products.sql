BEGIN;
CREATE FUNCTION public._validate_storage_migration_products(
  p_household_id uuid, p_source jsonb, p_target jsonb
) RETURNS void LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  pair record;
  old_size numeric;
  old_unit text;
  new_size numeric;
  new_unit text;
BEGIN
  PERFORM public._validate_storage_migration_stock(p_household_id, p_source, p_target);
  FOR pair IN
    SELECT s.r->'data' AS old_data, t.r->'data' AS new_data, p.r->'data' AS product
    FROM jsonb_array_elements(p_source) AS s(r)
    JOIN jsonb_array_elements(p_target) AS t(r) ON s.r->>'id' = t.r->>'id'
    LEFT JOIN jsonb_array_elements(p_target) AS p(r)
      ON p.r->>'kind' = 'product' AND p.r->>'id' = t.r->'data'->>'productId'
    WHERE s.r->>'kind' = 'stock'
  LOOP
    IF pair.product IS NULL OR NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(p_target) AS l(r)
      WHERE r->>'kind' = 'location' AND r->>'id' = pair.new_data->>'locationId'
    ) THEN
      RAISE EXCEPTION 'Missing stock product or location';
    END IF;
    old_size := replace(nullif(btrim(pair.old_data->>'packSize'), ''), ',', '.')::numeric;
    old_unit := lower(btrim(pair.old_data->>'packUnit'));
    IF old_unit = 'kg' THEN old_size := old_size * 1000; old_unit := 'g';
    ELSIF old_unit = 'l' THEN old_size := old_size * 1000; old_unit := 'ml';
    ELSIF old_unit IN ('stk','stück') THEN old_unit := 'pieces';
    END IF;
    IF old_size IS NULL OR old_size <= 0 OR old_unit IS NULL
      OR old_unit NOT IN ('g','ml','pieces') THEN
      old_size := NULL; old_unit := NULL;
    END IF;
    new_size := (pair.product->>'packSize')::numeric;
    new_unit := pair.product->>'packUnit';
    IF old_unit IS DISTINCT FROM new_unit
      OR (old_size IS NULL) <> (new_size IS NULL)
      OR (old_size IS NOT NULL AND (
        new_size <= 0 OR
        (old_unit = 'pieces' AND (old_size <> new_size OR new_size <> trunc(new_size)))
        OR (old_unit IN ('g','ml') AND abs(old_size - new_size) *
          ((pair.new_data->>'closed')::numeric + (pair.new_data->>'opened')::numeric) > 0.01)
        OR abs(old_size - new_size) > 0.01
      )) THEN
      RAISE EXCEPTION 'Stock package metadata changed';
    END IF;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public._validate_storage_migration_products(uuid,jsonb,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
