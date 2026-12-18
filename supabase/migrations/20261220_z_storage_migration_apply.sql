-- Private migration implementation and rollback-only staging entry point.
-- Promotion retains the maintenance pause; no v2 clients are enabled.
BEGIN;
CREATE FUNCTION public._apply_storage_migration_paused(
  p_household_id uuid, p_source jsonb, p_target jsonb, p_mappings jsonb,
  p_rule_units jsonb
) RETURNS void LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  contract public.household_storage_contracts%ROWTYPE;
  before_dependencies jsonb;
  after_dependencies jsonb;
  actual_rows jsonb;
  source_full_rows jsonb;
  target_full_rows jsonb;
BEGIN
  SELECT * INTO STRICT contract FROM public.household_storage_contracts
    WHERE household_id = p_household_id FOR UPDATE;
  IF contract.version <> 1 OR NOT contract.writes_paused THEN
    RAISE EXCEPTION 'Paused version-1 household required';
  END IF;
  IF public._storage_migration_source(p_household_id) IS DISTINCT FROM p_source
    OR p_source->'archivePending' IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'Stale or incomplete migration source';
  END IF;
  PERFORM public._validate_storage_migration_products(p_household_id, p_source->'rows', p_target);
  before_dependencies := public._storage_migration_dependency_snapshot(p_household_id);
  IF before_dependencies->'orphanRules' IS DISTINCT FROM '0'::jsonb
    OR jsonb_typeof(p_rule_units) IS DISTINCT FROM 'object'
    OR EXISTS (
      SELECT 1 FROM jsonb_object_keys(p_rule_units) AS k(id)
      WHERE NOT (before_dependencies->'ruleUnits' ? k.id)
    ) OR EXISTS (
      SELECT 1 FROM jsonb_object_keys(before_dependencies->'ruleUnits') AS k(id)
      WHERE NOT (p_rule_units ? k.id)
    ) THEN
    RAISE EXCEPTION 'Invalid consumption rule plan';
  END IF;
  -- Rule units must agree with the normalized product of the same stock row.
  IF EXISTS (
    SELECT 1 FROM jsonb_each_text(p_rule_units) AS u(stock_id, unit_name)
    LEFT JOIN LATERAL (
      SELECT r->'data' AS data FROM jsonb_array_elements(p_target) AS t(r)
      WHERE r->>'kind' = 'stock' AND r->>'id' = u.stock_id
    ) s ON true
    LEFT JOIN LATERAL (
      SELECT r->'data' AS data FROM jsonb_array_elements(p_target) AS t(r)
      WHERE r->>'kind' = 'product' AND r->>'id' = s.data->>'productId'
    ) p ON true
    WHERE p.data IS NULL OR u.unit_name IS NULL
      OR u.unit_name IS DISTINCT FROM p.data->>'stockUnit'
  ) THEN
    RAISE EXCEPTION 'Consumption rule unit differs from normalized product';
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.id), '[]'::jsonb)
    INTO source_full_rows FROM public.household_items i WHERE i.household_id = p_household_id;
  INSERT INTO public.household_storage_migration_transactions(household_id, transaction_id)
    VALUES (p_household_id, pg_current_xact_id());

  UPDATE public.household_items i SET data = t.r->'data'
    FROM jsonb_array_elements(p_target) AS t(r)
    WHERE i.household_id = p_household_id AND i.id = t.r->>'id'
      AND i.data IS DISTINCT FROM t.r->'data';

  INSERT INTO public.household_items(household_id,id,kind,data)
    SELECT p_household_id, r->>'id', r->>'kind', r->'data'
    FROM jsonb_array_elements(p_target) AS t(r)
    WHERE NOT EXISTS (SELECT 1 FROM public.household_items i
      WHERE i.household_id = p_household_id AND i.id = t.r->>'id');

  DELETE FROM public.household_items i
    WHERE i.household_id = p_household_id AND i.kind IN ('cat','catalog')
      AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_target) AS t(r)
        WHERE t.r->>'id' = i.id);

  UPDATE public.inventory_consumption_rules r SET stock_unit = p_rule_units->>r.stock_id
    WHERE r.household_id = p_household_id
      AND r.stock_unit IS DISTINCT FROM p_rule_units->>r.stock_id;

  -- Execute deferred integrity checks before comparing the target and dependencies.
  SET CONSTRAINTS ALL IMMEDIATE;
  after_dependencies := public._storage_migration_dependency_snapshot(p_household_id);
  IF (before_dependencies - 'ruleUnits') IS DISTINCT FROM (after_dependencies - 'ruleUnits')
    OR after_dependencies->'ruleUnits' IS DISTINCT FROM p_rule_units THEN
    RAISE EXCEPTION 'Protected dependencies changed';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('household_id',i.household_id,
    'id',i.id,'kind',i.kind,'data',i.data) ORDER BY i.id), '[]'::jsonb)
    INTO actual_rows FROM public.household_items i WHERE i.household_id = p_household_id;
  IF actual_rows IS DISTINCT FROM (
    SELECT coalesce(jsonb_agg(r ORDER BY r->>'id'), '[]'::jsonb)
    FROM jsonb_array_elements(p_target) AS t(r)
  ) THEN
    RAISE EXCEPTION 'Target rows differ from plan';
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.id), '[]'::jsonb)
    INTO target_full_rows FROM public.household_items i WHERE i.household_id = p_household_id;
  INSERT INTO public.household_storage_migration_journal(
    household_id,source_version,target_version,source_rows,target_rows,dependency_snapshot,mappings
  ) VALUES (p_household_id,1,2,p_source->'rows',p_target,before_dependencies,
    jsonb_build_object('plan',p_mappings,'sourceFullRows',source_full_rows,
      'targetFullRows',target_full_rows,'targetDependencies',after_dependencies));
  DELETE FROM public.household_storage_migration_transactions WHERE household_id = p_household_id;
  UPDATE public.household_storage_contracts SET version = 2
    WHERE household_id = p_household_id AND version = 1 AND writes_paused;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Storage contract promotion failed';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._apply_storage_migration_paused(uuid,jsonb,jsonb,jsonb,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public._stage_storage_migration(
  p_household_id uuid, p_source jsonb, p_target jsonb, p_mappings jsonb,
  p_rule_units jsonb
) RETURNS void LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public._apply_storage_migration_paused(p_household_id, p_source, p_target, p_mappings, p_rule_units);
  IF NOT EXISTS (SELECT 1 FROM public.household_storage_contracts
    WHERE household_id = p_household_id AND version = 2 AND writes_paused) THEN
    RAISE EXCEPTION 'Expected paused version-2 contract';
  END IF;
  RAISE EXCEPTION 'Migration staging completed; intentional rollback pending v2 cutover';
END;
$$;
REVOKE ALL ON FUNCTION public._stage_storage_migration(uuid,jsonb,jsonb,jsonb,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
