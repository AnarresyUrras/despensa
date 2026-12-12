-- DOMAIN-01 (#70): read-only server-side validation of a prepared package.
-- This is NOT a cutover. It does not enable new kinds or authorize writes.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;

CREATE FUNCTION public._validate_domain_migration_package(p_household_id uuid, p_package jsonb)
RETURNS void
LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  source_snapshot jsonb;
  target_rows jsonb;
  mappings jsonb;
  legacy jsonb;
  entity jsonb;
  batch jsonb;
  mapping jsonb;
  legacy_id text;
  legacy_kind text;
  entity_kind text;
  batch_kind text;
  expected_batch_id text;
  first_count numeric;
  second_count numeric;
BEGIN
  IF jsonb_typeof(p_package) IS DISTINCT FROM 'object'
    OR p_package->>'householdId' IS DISTINCT FROM p_household_id::text
    OR p_package->'sourceVersion' IS DISTINCT FROM '1'::jsonb
    OR p_package->'targetVersion' IS DISTINCT FROM '2'::jsonb
    OR jsonb_typeof(p_package->'targetRows') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_package->'mappings') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'DOMAIN-01: invalid migration package' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.household_domain_versions
      WHERE household_id = p_household_id AND domain_version = 1) THEN
    RAISE EXCEPTION 'DOMAIN-01: source domain version is not 1' USING ERRCODE = '22023';
  END IF;
  source_snapshot := public._read_domain_migration_source(p_household_id);
  IF p_package->'sourceSnapshot' IS DISTINCT FROM source_snapshot THEN
    RAISE EXCEPTION 'DOMAIN-01: source snapshot changed' USING ERRCODE = '22023';
  END IF;
  target_rows := p_package->'targetRows';
  mappings := p_package->'mappings';

  IF EXISTS (SELECT 1 FROM jsonb_array_elements(target_rows) AS r(row_data)
    WHERE jsonb_typeof(row_data) IS DISTINCT FROM 'object'
      OR jsonb_typeof(row_data->'id') IS DISTINCT FROM 'string'
      OR row_data->>'id' = '' OR row_data->>'id' ~ '^[[:space:]]|[[:space:]]$'
      OR jsonb_typeof(row_data->'kind') IS DISTINCT FROM 'string'
      OR row_data->>'kind' NOT IN ('product','stock_batch','recipe','cooked_batch','log','catalog','shopping','plan','purchase','cook','cat')
      OR jsonb_typeof(row_data->'data') IS DISTINCT FROM 'object'
      OR row_data->'data'->'id' IS DISTINCT FROM row_data->'id'
      OR row_data - ARRAY['id','kind','data'] <> '{}'::jsonb)
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(target_rows) AS r(row_data)
      GROUP BY row_data->>'id' HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'DOMAIN-01: invalid target row or duplicate identifier' USING ERRCODE = '22023';
  END IF;

  -- A conversion must retain exactly one identity for each source row,
  -- plus exactly one deterministic batch for each nonempty stock/meal.
  FOR legacy IN SELECT value FROM jsonb_array_elements(source_snapshot->'rows') LOOP
    legacy_id := legacy->>'id';
    legacy_kind := legacy->>'kind';
    entity_kind := CASE legacy_kind WHEN 'stock' THEN 'product' WHEN 'meal' THEN 'recipe' ELSE legacy_kind END;
    SELECT row_data->'data' INTO entity FROM jsonb_array_elements(target_rows) AS r(row_data)
      WHERE row_data->>'id' = legacy_id AND row_data->>'kind' = entity_kind;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'DOMAIN-01: missing source identity' USING ERRCODE = '22023';
    END IF;
    IF legacy_kind IN ('log','catalog','purchase','cat') OR
      (legacy_kind = 'plan' AND legacy->'data'->'done' = 'true'::jsonb) OR
      (legacy_kind = 'shopping' AND (legacy->'data'->'done' = 'true'::jsonb OR legacy->'data'->'invalidated' = 'true'::jsonb)) THEN
      IF entity IS DISTINCT FROM jsonb_set(legacy->'data','{id}',to_jsonb(legacy_id)) THEN
        RAISE EXCEPTION 'DOMAIN-01: historical or unrelated data changed' USING ERRCODE = '22023';
      END IF;
    END IF;
    IF legacy_kind NOT IN ('stock','meal') THEN CONTINUE; END IF;
    IF legacy_kind = 'stock' THEN
      batch_kind := 'stock_batch';
      expected_batch_id := 'stock-batch:legacy:' || legacy_id;
      IF jsonb_typeof(legacy->'data'->'closed') IS DISTINCT FROM 'number'
        OR jsonb_typeof(legacy->'data'->'opened') IS DISTINCT FROM 'number' THEN
        RAISE EXCEPTION 'DOMAIN-01: invalid legacy stock quantity' USING ERRCODE = '22023';
      END IF;
      first_count := (legacy->'data'->>'closed')::numeric;
      second_count := (legacy->'data'->>'opened')::numeric;
    ELSE
      batch_kind := 'cooked_batch';
      expected_batch_id := 'cooked-batch:legacy:' || legacy_id;
      IF jsonb_typeof(legacy->'data'->'portions') IS DISTINCT FROM 'number'
        OR (legacy->'data' ? 'small' AND jsonb_typeof(legacy->'data'->'small') IS DISTINCT FROM 'number') THEN
        RAISE EXCEPTION 'DOMAIN-01: invalid legacy portion quantity' USING ERRCODE = '22023';
      END IF;
      second_count := coalesce((legacy->'data'->>'small')::numeric,0);
      first_count := (legacy->'data'->>'portions')::numeric - second_count;
      IF entity->'photoPath' IS DISTINCT FROM legacy->'data'->'photoPath'
        OR entity->'pdfPath' IS DISTINCT FROM legacy->'data'->'pdfPath' THEN
        RAISE EXCEPTION 'DOMAIN-01: recipe attachment reference changed' USING ERRCODE = '22023';
      END IF;
    END IF;
    IF first_count < 0 OR second_count < 0 OR first_count <> trunc(first_count)
      OR second_count <> trunc(second_count) OR first_count + second_count > 9007199254740991 THEN
      RAISE EXCEPTION 'DOMAIN-01: invalid legacy counts' USING ERRCODE = '22023';
    END IF;
    IF first_count + second_count = 0 THEN expected_batch_id := NULL; END IF;
    SELECT row_data INTO mapping FROM jsonb_array_elements(mappings) AS r(row_data)
      WHERE row_data->>'legacyKind' = legacy_kind AND row_data->>'legacyId' = legacy_id;
    IF NOT FOUND OR mapping->'legacyId' IS DISTINCT FROM to_jsonb(legacy_id)
      OR mapping->'entityId' IS DISTINCT FROM to_jsonb(legacy_id)
      OR mapping->'batchId' IS DISTINCT FROM coalesce(to_jsonb(expected_batch_id),'null'::jsonb) THEN
      RAISE EXCEPTION 'DOMAIN-01: invalid migration mapping' USING ERRCODE = '22023';
    END IF;
    IF expected_batch_id IS NULL THEN CONTINUE; END IF;
    SELECT row_data->'data' INTO batch FROM jsonb_array_elements(target_rows) AS r(row_data)
      WHERE row_data->>'id' = expected_batch_id AND row_data->>'kind' = batch_kind;
    IF NOT FOUND OR (legacy_kind = 'stock' AND (
        batch->'productId' IS DISTINCT FROM to_jsonb(legacy_id)
        OR batch->'closed' IS DISTINCT FROM to_jsonb(first_count)
        OR batch->'opened' IS DISTINCT FROM to_jsonb(second_count)))
      OR (legacy_kind = 'meal' AND (
        batch->'recipeId' IS DISTINCT FROM to_jsonb(legacy_id)
        OR batch->'medium' IS DISTINCT FROM to_jsonb(first_count)
        OR batch->'small' IS DISTINCT FROM to_jsonb(second_count))) THEN
      RAISE EXCEPTION 'DOMAIN-01: batch identity or quantity changed' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  IF jsonb_array_length(mappings) <> (SELECT count(*) FROM jsonb_array_elements(source_snapshot->'rows') AS r(row_data)
      WHERE row_data->>'kind' IN ('stock','meal'))
    OR jsonb_array_length(target_rows) <> jsonb_array_length(source_snapshot->'rows') +
      (SELECT count(*) FROM jsonb_array_elements(mappings) AS r(row_data) WHERE jsonb_typeof(row_data->'batchId') = 'string') THEN
    RAISE EXCEPTION 'DOMAIN-01: unexpected extra rows or mappings' USING ERRCODE = '22023';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public._validate_domain_migration_package(uuid,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
