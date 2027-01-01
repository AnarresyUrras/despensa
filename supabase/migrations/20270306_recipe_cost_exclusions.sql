-- Optional cost-only recipe preference. No table changes or data rewrite.
-- Preserve the existing strict validator, including linked-shopping IDs.
CREATE OR REPLACE FUNCTION public._validate_structured_recipe_details(details jsonb)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  servings numeric;
  entry jsonb;
  quantity_type text;
BEGIN
  IF details ? 'recipeServings' AND details->'recipeServings' <> 'null'::jsonb THEN
    IF jsonb_typeof(details->'recipeServings') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'Invalid recipe servings' USING ERRCODE = '22023';
    END IF;
    servings := (details->>'recipeServings')::numeric;
    IF servings < 1 OR servings > 9007199254740991 OR trunc(servings) <> servings THEN
      RAISE EXCEPTION 'Invalid recipe servings' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF details ? 'recipeSteps' THEN
    IF jsonb_typeof(details->'recipeSteps') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Invalid recipe steps' USING ERRCODE = '22023';
    END IF;
    FOR entry IN SELECT value FROM jsonb_array_elements(details->'recipeSteps') LOOP
      IF jsonb_typeof(entry) IS DISTINCT FROM 'string' OR entry#>>'{}' !~ '[^[:space:]]' THEN
        RAISE EXCEPTION 'Invalid recipe step' USING ERRCODE = '22023';
      END IF;
    END LOOP;
  END IF;
  IF details ? 'recipeIngredients' THEN
    IF jsonb_typeof(details->'recipeIngredients') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Invalid recipe ingredients' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(details->'recipeIngredients') x WHERE x ? 'shoppingIngredientId'
      GROUP BY x->>'shoppingIngredientId' HAVING count(*)>1) THEN
      RAISE EXCEPTION 'Duplicate recipe ingredient identity' USING ERRCODE='22023';
    END IF;
    FOR entry IN SELECT value FROM jsonb_array_elements(details->'recipeIngredients') LOOP
      IF jsonb_typeof(entry) IS DISTINCT FROM 'object'
         OR NOT (entry ?& ARRAY['name','qty','unit'])
         OR entry - ARRAY['name','qty','unit','stockId','productEan','catalogProductId','reuseMapping','shoppingIngredientId','ignoreCost'] <> '{}'::jsonb
         OR (entry ? 'ignoreCost' AND jsonb_typeof(entry->'ignoreCost') IS DISTINCT FROM 'boolean')
         OR (entry ? 'shoppingIngredientId' AND (jsonb_typeof(entry->'shoppingIngredientId') IS DISTINCT FROM 'string' OR entry->>'shoppingIngredientId' !~ '^(legacy:[0-9]+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$'))
         OR jsonb_typeof(entry->'name') IS DISTINCT FROM 'string'
         OR entry->>'name' !~ '[^[:space:]]'
         OR jsonb_typeof(entry->'unit') IS DISTINCT FROM 'string'
         OR (entry ? 'stockId' AND (jsonb_typeof(entry->'stockId') IS DISTINCT FROM 'string'
           OR entry->>'stockId' !~ '[^[:space:]]' OR length(entry->>'stockId') > 200))
         OR (entry ? 'productEan' AND (NOT (entry ? 'stockId') OR jsonb_typeof(entry->'productEan') IS DISTINCT FROM 'string' OR entry->>'productEan' !~ '[^[:space:]]' OR length(entry->>'productEan') > 200))
         OR (entry ? 'catalogProductId' AND (NOT (entry ? 'stockId') OR jsonb_typeof(entry->'catalogProductId') IS DISTINCT FROM 'string' OR entry->>'catalogProductId' !~ '[^[:space:]]' OR length(entry->>'catalogProductId') > 200))
         OR (entry ? 'reuseMapping' AND (NOT (entry ? 'stockId') OR jsonb_typeof(entry->'reuseMapping') IS DISTINCT FROM 'boolean')) THEN
        RAISE EXCEPTION 'Invalid recipe ingredient' USING ERRCODE = '22023';
      END IF;
      quantity_type := jsonb_typeof(entry->'qty');
      IF quantity_type = 'number' THEN
        IF (entry->>'qty')::numeric <= 0 OR (entry->>'qty')::numeric > 1.7976931348623157e308::numeric THEN
          RAISE EXCEPTION 'Invalid recipe ingredient quantity' USING ERRCODE = '22023';
        END IF;
      ELSIF quantity_type = 'string' THEN
        IF entry->>'qty' !~ '[^[:space:]]' THEN
          RAISE EXCEPTION 'Invalid recipe ingredient quantity' USING ERRCODE = '22023';
        END IF;
      ELSIF quantity_type IS DISTINCT FROM 'null' THEN
        RAISE EXCEPTION 'Invalid recipe ingredient quantity' USING ERRCODE = '22023';
      END IF;
    END LOOP;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._validate_structured_recipe_details(jsonb) FROM PUBLIC, anon, authenticated, service_role;
