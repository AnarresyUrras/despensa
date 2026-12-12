-- DOMAIN-01 (#70): read a consistent, authoritative legacy snapshot.
-- Requires the protected domain migration ledger. This is a private
-- administrator-only preparation helper, not a cutover or public RPC.
-- No household records, kind constraints or operation receipts are changed.

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;

CREATE FUNCTION public._read_domain_migration_source(p_household_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
SET timezone = 'UTC'
AS $function$
DECLARE
  source_rows jsonb;
  legacy_archive jsonb;
  source_data jsonb;
BEGIN
  IF p_household_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.households WHERE id = p_household_id
  ) THEN
    RAISE EXCEPTION 'DOMAIN-01: unknown household' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.household_domain_migrations
    WHERE household_id = p_household_id AND target_version = 2
  ) THEN
    RAISE EXCEPTION 'DOMAIN-01: household already migrated' USING ERRCODE = '22023';
  END IF;

  -- A STABLE function reads a single statement snapshot. The final writer
  -- must re-read and compare this snapshot under its cutover write fence.
  SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.id COLLATE "C"), '[]'::jsonb)
    INTO source_rows
    FROM public.household_items i WHERE i.household_id = p_household_id;

  SELECT to_jsonb(h) INTO legacy_archive
    FROM public.household_data h WHERE h.household_id = p_household_id;

  -- Do not initialize a household, generate IDs, or import old JSON here.
  -- The existing initialization workflow must finish before DOMAIN-01.
  IF jsonb_array_length(source_rows) = 0 THEN
    RAISE EXCEPTION 'DOMAIN-01: household row initialization required' USING ERRCODE = '22023';
  END IF;
  IF legacy_archive IS NOT NULL AND (
    jsonb_typeof(legacy_archive->'data') IS DISTINCT FROM 'object'
    OR ((legacy_archive->'data') - 'migrated' <> '{}'::jsonb
      AND (legacy_archive->'data'->'migrated') IS DISTINCT FROM 'true'::jsonb)
  ) THEN
    RAISE EXCEPTION 'DOMAIN-01: unconfirmed legacy archive' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(source_rows) AS r(row_data)
    WHERE row_data->>'kind' NOT IN ('stock', 'meal', 'log', 'catalog', 'shopping', 'plan', 'purchase', 'cook', 'cat')
       OR jsonb_typeof(row_data->'data') IS DISTINCT FROM 'object'
       OR jsonb_typeof(row_data->'data'->'id') IS NULL
       OR jsonb_typeof(row_data->'data'->'id') NOT IN ('string', 'number')
       OR row_data->'data'->>'id' IS DISTINCT FROM row_data->>'id'
       OR row_data->>'id' = ''
       OR (row_data->>'id') ~ '^[[:space:]]|[[:space:]]$'
       OR CASE WHEN jsonb_typeof(row_data->'data'->'id') = 'number' THEN
         (row_data->'data'->>'id') !~ '^-?(0|[1-9][0-9]*)$'
         OR abs((row_data->'data'->>'id')::numeric) > 9007199254740991
         ELSE false END
  ) THEN
    RAISE EXCEPTION 'DOMAIN-01: inconsistent legacy record identity or kind' USING ERRCODE = '22023';
  END IF;

  -- Match the JavaScript preflight collection contract. Preserve raw payloads
  -- and all original row metadata separately for recovery and stale detection.
  SELECT jsonb_object_agg(k.collection, coalesce((
    SELECT jsonb_agg(r.row_data->'data' ORDER BY (r.row_data->>'id') COLLATE "C")
    FROM jsonb_array_elements(source_rows) AS r(row_data)
    WHERE r.row_data->>'kind' = k.kind
  ), '[]'::jsonb)) INTO source_data
  FROM (VALUES
    ('stock', 'stock'), ('freezerMeals', 'meal'), ('freezerLog', 'log'),
    ('catalog', 'catalog'), ('shopping', 'shopping'), ('plan', 'plan'),
    ('purchases', 'purchase'), ('cooks', 'cook'), ('categories', 'cat')
  ) AS k(collection, kind);

  RETURN jsonb_build_object(
    'sourceVersion', 1,
    'householdId', p_household_id,
    'source', source_data,
    'rows', source_rows,
    'archive', legacy_archive
  );
END;
$function$;

REVOKE ALL ON FUNCTION public._read_domain_migration_source(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

DO $verify_permissions$
DECLARE
  api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF has_function_privilege(api_role, 'public._read_domain_migration_source(uuid)', 'EXECUTE') THEN
      RAISE EXCEPTION 'DOMAIN-01: unexpected source helper permission %', api_role;
    END IF;
  END LOOP;
END;
$verify_permissions$;

COMMIT;
