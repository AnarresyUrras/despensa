BEGIN;
CREATE FUNCTION public._validate_storage_migration_stock(
  p_household_id uuid, p_source jsonb, p_target jsonb
) RETURNS void LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  pair record;
  field text;
  old_value numeric;
  new_value numeric;
BEGIN
  PERFORM public._validate_storage_migration_contents(p_household_id, p_source, p_target);
  FOR pair IN
    SELECT s.r->'data' AS old_data, t.r->'data' AS new_data
    FROM jsonb_array_elements(p_source) AS s(r)
    JOIN jsonb_array_elements(p_target) AS t(r) ON s.r->>'id' = t.r->>'id'
    WHERE s.r->>'kind' = 'stock'
  LOOP
    FOREACH field IN ARRAY ARRAY['closed','opened','min'] LOOP
      old_value := replace(coalesce(pair.old_data->>field,
        CASE WHEN field = 'min' THEN '0' END), ',', '.')::numeric;
      new_value := (pair.new_data->>field)::numeric;
      IF old_value IS NULL OR new_value IS NULL
        OR old_value < 0 OR old_value <> trunc(old_value)
        OR old_value > 9007199254740991
        OR old_value IS DISTINCT FROM new_value THEN
        RAISE EXCEPTION 'Stock count changed or invalid: %', field;
      END IF;
    END LOOP;
    old_value := replace(nullif(pair.old_data->>'openedRemaining',''), ',', '.')::numeric;
    new_value := (pair.new_data->>'openedRemaining')::numeric;
    IF old_value IS DISTINCT FROM new_value OR old_value < 0 THEN
      RAISE EXCEPTION 'Stock remainder changed or invalid';
    END IF;
    IF (pair.old_data - ARRAY['name','ean','location','unit','packSize','packUnit',
        'productId','locationId','closed','opened','min','openedRemaining'])
      IS DISTINCT FROM
       (pair.new_data - ARRAY['name','ean','location','unit','packSize','packUnit',
        'productId','locationId','closed','opened','min','openedRemaining']) THEN
      RAISE EXCEPTION 'Protected stock metadata changed';
    END IF;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public._validate_storage_migration_stock(uuid,jsonb,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
