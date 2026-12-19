-- BUG-143: structured recipe validation for the normalized storage contract.
-- Retain the legacy validator and existing write authorization. A staged
-- migration may insert the referenced product after updating the recipe.
BEGIN;

CREATE FUNCTION public._normalized_recipe_write_context(p_household_id uuid)
RETURNS boolean LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT public._storage_v2_write_authorized(p_household_id) OR EXISTS (
    SELECT 1 FROM public.household_storage_migration_transactions m
    JOIN public.household_storage_contracts c USING (household_id)
    WHERE m.household_id=p_household_id AND c.version=1 AND c.writes_paused
      AND m.transaction_id=pg_current_xact_id_if_assigned()
  );
$$;
REVOKE ALL ON FUNCTION public._normalized_recipe_write_context(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public._guard_structured_recipe_details()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  field_name text;
  value jsonb;
  entry jsonb;
  compatible jsonb;
  legacy_entries jsonb;
BEGIN
  IF NEW.kind<>'meal' THEN RETURN NEW; END IF;
  FOREACH field_name IN ARRAY ARRAY['recipeServings','recipeSteps','recipeIngredients'] LOOP
    IF NOT NEW.data ? field_name THEN CONTINUE; END IF;
    IF TG_OP='UPDATE' AND NEW.data->field_name IS NOT DISTINCT FROM OLD.data->field_name
      AND OLD.kind=NEW.kind THEN CONTINUE; END IF;
    value := NEW.data->field_name;
    IF field_name='recipeIngredients' AND jsonb_typeof(value)='array'
      AND public._normalized_recipe_write_context(NEW.household_id) THEN
      legacy_entries := '[]'::jsonb;
      FOR entry IN SELECT jsonb_array_elements(value) LOOP
        IF jsonb_typeof(entry) IS DISTINCT FROM 'object' OR entry ? 'catalogProductId' THEN
          RAISE EXCEPTION 'Invalid normalized recipe ingredient' USING ERRCODE='22023';
        END IF;
        compatible := entry;
        IF entry ? 'productId' THEN
          IF jsonb_typeof(entry->'productId') IS DISTINCT FROM 'string'
            OR entry->>'productId' !~ '^product-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            RAISE EXCEPTION 'Invalid normalized recipe product ID' USING ERRCODE='22023';
          END IF;
          compatible := compatible-'productId';
          -- A normalized product reference can survive removal of its stock
          -- placement. Validate reference attributes even without a stock ID.
          IF NOT entry ? 'stockId' THEN
            IF (entry ? 'productEan' AND (jsonb_typeof(entry->'productEan') IS DISTINCT FROM 'string'
                OR entry->>'productEan' !~ '[^[:space:]]' OR length(entry->>'productEan')>200))
              OR (entry ? 'reuseMapping' AND jsonb_typeof(entry->'reuseMapping') IS DISTINCT FROM 'boolean') THEN
              RAISE EXCEPTION 'Invalid normalized recipe product attributes' USING ERRCODE='22023';
            END IF;
            compatible := compatible - ARRAY['productEan','reuseMapping'];
          END IF;
        END IF;
        legacy_entries := legacy_entries || jsonb_build_array(compatible);
      END LOOP;
      value := legacy_entries;
    END IF;
    PERFORM public._validate_structured_recipe_details(jsonb_build_object(field_name,value));
  END LOOP;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._guard_structured_recipe_details()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public._guard_normalized_recipe_references()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  saved jsonb;
  field_name text;
  entry jsonb;
  product jsonb;
  stock jsonb;
  product_id text;
  stock_id text;
BEGIN
  -- A v2 writer may have cleared its private marker before transaction end.
  -- All v2 meal rows still require valid references at the deferred check.
  IF NOT EXISTS (SELECT 1 FROM public.household_storage_contracts
      WHERE household_id=NEW.household_id AND version=2)
    AND NOT public._normalized_recipe_write_context(NEW.household_id) THEN RETURN NULL; END IF;
  IF TG_OP='UPDATE' AND OLD.kind=NEW.kind
    AND OLD.data->'ingredients' IS NOT DISTINCT FROM NEW.data->'ingredients'
    AND OLD.data->'recipeIngredients' IS NOT DISTINCT FROM NEW.data->'recipeIngredients' THEN RETURN NULL; END IF;
  -- Validate the final row, not an earlier version queued in this transaction.
  SELECT i.data INTO saved FROM public.household_items i
    WHERE i.household_id=NEW.household_id AND i.id=NEW.id AND i.kind='meal';
  IF NOT FOUND THEN RETURN NULL; END IF;
  FOREACH field_name IN ARRAY ARRAY['ingredients','recipeIngredients'] LOOP
    IF NOT saved ? field_name OR saved->field_name='null'::jsonb THEN CONTINUE; END IF;
    IF jsonb_typeof(saved->field_name) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Invalid normalized ingredient list' USING ERRCODE='22023';
    END IF;
    FOR entry IN SELECT jsonb_array_elements(saved->field_name) LOOP
      IF jsonb_typeof(entry) IS DISTINCT FROM 'object' OR entry->>'catalogProductId' IS NOT NULL THEN
        RAISE EXCEPTION 'Invalid normalized ingredient reference' USING ERRCODE='22023';
      END IF;
      product_id := entry->>'productId';
      stock_id := entry->>'stockId';
      IF product_id IS NULL AND stock_id IS NULL THEN CONTINUE; END IF;
      SELECT i.data INTO product FROM public.household_items i
        WHERE i.household_id=NEW.household_id AND i.id=product_id AND i.kind='product';
      IF NOT FOUND THEN RAISE EXCEPTION 'Unknown normalized recipe product' USING ERRCODE='22023'; END IF;
      IF nullif(product->>'ean','') IS NOT NULL AND entry->>'productEan' IS NOT NULL
        AND product->>'ean' IS DISTINCT FROM entry->>'productEan' THEN
        RAISE EXCEPTION 'Conflicting normalized recipe barcode' USING ERRCODE='22023';
      END IF;
      IF stock_id IS NOT NULL THEN
        SELECT i.data INTO stock FROM public.household_items i
          WHERE i.household_id=NEW.household_id AND i.id=stock_id AND i.kind='stock';
        IF FOUND AND stock->>'productId' IS DISTINCT FROM product_id THEN
          RAISE EXCEPTION 'Conflicting normalized recipe stock' USING ERRCODE='22023';
        END IF;
      END IF;
    END LOOP;
  END LOOP;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._guard_normalized_recipe_references()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE CONSTRAINT TRIGGER normalized_recipe_references
AFTER INSERT OR UPDATE ON public.household_items
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
WHEN (NEW.kind='meal') EXECUTE FUNCTION public._guard_normalized_recipe_references();

COMMIT;
