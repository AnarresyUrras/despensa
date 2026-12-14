-- RECIPE-02 (#76): additive recipe metadata; no data rewrite or quantity changes.
-- Deploy and validate on an isolated test database before enabling the cloud editor.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public._validate_structured_recipe_details(details jsonb)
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
    FOR entry IN SELECT value FROM jsonb_array_elements(details->'recipeIngredients') LOOP
      IF jsonb_typeof(entry) IS DISTINCT FROM 'object'
         OR NOT (entry ?& ARRAY['name','qty','unit'])
         OR entry - ARRAY['name','qty','unit'] <> '{}'::jsonb
         OR jsonb_typeof(entry->'name') IS DISTINCT FROM 'string'
         OR entry->>'name' !~ '[^[:space:]]'
         OR jsonb_typeof(entry->'unit') IS DISTINCT FROM 'string' THEN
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

-- Validate new or changed recipe metadata on every write path, including generic
-- creation of zero-portion recipes and atomic creation of cooked meals. Existing
-- legacy rows are not rewritten. This trigger has no data access or mutations.
CREATE FUNCTION public._guard_structured_recipe_details()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  field_name text;
BEGIN
  IF NEW.kind <> 'meal' THEN RETURN NEW; END IF;
  FOREACH field_name IN ARRAY ARRAY['recipeServings','recipeSteps','recipeIngredients'] LOOP
    IF NEW.data ? field_name THEN
      IF TG_OP = 'INSERT' THEN
        PERFORM public._validate_structured_recipe_details(jsonb_build_object(field_name, NEW.data->field_name));
      ELSIF NEW.data->field_name IS DISTINCT FROM OLD.data->field_name OR OLD.kind IS DISTINCT FROM NEW.kind THEN
        PERFORM public._validate_structured_recipe_details(jsonb_build_object(field_name, NEW.data->field_name));
      END IF;
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._guard_structured_recipe_details() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER structured_recipe_details_guard BEFORE INSERT OR UPDATE ON public.household_items
FOR EACH ROW EXECUTE FUNCTION public._guard_structured_recipe_details();

-- Extend only the meal allowlist and the value validator in the installed
-- FREEZER-01 workflow. Preserve locking, membership, compare-and-set, ledger,
-- stock allowlists and all quantity logic. Fail closed if either anchor differs.
DO $migration$
DECLARE
  workflow regprocedure := 'public._apply_inventory_workflow(uuid,uuid,text,jsonb)'::regprocedure;
  definition text := pg_get_functiondef(workflow);
  old_fields constant text := 'permitted_keys := ARRAY[''name'',''date'',''portions'',''small'',''location'',''box'',''category'',''recipeUrl'',''recipeText'',''photoPath'',''pdfPath'',''ingredients''];';
  new_fields constant text := 'permitted_keys := ARRAY[''name'',''date'',''portions'',''small'',''location'',''box'',''category'',''recipeUrl'',''recipeText'',''photoPath'',''pdfPath'',''ingredients'',''recipeServings'',''recipeSteps'',''recipeIngredients''];';
  old_validator constant text := 'ELSIF jsonb_typeof(payload->''changes''->change_key) IS DISTINCT FROM ''string'' THEN';
  new_validator constant text := $replacement$ELSIF item_kind='meal' AND change_key=ANY(ARRAY['recipeServings','recipeSteps','recipeIngredients']) THEN
          PERFORM public._validate_structured_recipe_details(jsonb_build_object(change_key,payload->'changes'->change_key));
        ELSIF jsonb_typeof(payload->'changes'->change_key) IS DISTINCT FROM 'string' THEN$replacement$;
BEGIN
  IF strpos(definition, 'public._freezer_resize_locations(') = 0
     OR length(definition) - length(replace(definition,old_fields,'')) <> length(old_fields)
     OR length(definition) - length(replace(definition,old_validator,'')) <> length(old_validator) THEN
    RAISE EXCEPTION 'Unexpected inventory workflow version; review installed migration before continuing';
  END IF;
  EXECUTE replace(replace(definition,old_fields,new_fields),old_validator,new_validator);
  IF strpos(pg_get_functiondef(workflow),new_fields) = 0 OR strpos(pg_get_functiondef(workflow),new_validator) = 0 THEN
    RAISE EXCEPTION 'Structured recipe edit contract was not installed';
  END IF;
END;
$migration$;
COMMIT;
