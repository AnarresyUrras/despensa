-- DOMAIN-01 (#70): administrator-only transactional cutover.
-- Do not deploy or invoke on production: v2 operations and clients are not ready.
-- Installation alone does not migrate any household.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;

ALTER TABLE public.household_domain_versions
  ADD COLUMN migration_txid xid8;
ALTER TABLE public.household_domain_migrations
  ADD COLUMN target_rows jsonb CHECK (target_rows IS NULL OR jsonb_typeof(target_rows) = 'array');
ALTER TABLE public.household_items DROP CONSTRAINT household_items_kind_check;
ALTER TABLE public.household_items ADD CONSTRAINT household_items_kind_check CHECK (
  kind IN ('stock','meal','log','catalog','shopping','plan','purchase','cook','cat',
           'product','stock_batch','recipe','cooked_batch')
);

-- The transaction marker is private and is never committed by the cutover.
-- A normal v1 client cannot create v2 rows; v2 remains entirely read-only.
CREATE OR REPLACE FUNCTION public._guard_household_domain_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
  target_hid uuid;
  active_version integer;
  migration_owner xid8;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.household_id IS DISTINCT FROM OLD.household_id THEN
    RAISE EXCEPTION 'DOMAIN-01: household reassignment is not allowed' USING ERRCODE = '22023';
  END IF;
  IF TG_OP = 'DELETE' THEN
    target_hid := OLD.household_id;
    IF NOT EXISTS (SELECT 1 FROM public.households WHERE id = target_hid) THEN RETURN OLD; END IF;
  ELSE
    target_hid := NEW.household_id;
  END IF;
  SELECT v.domain_version,v.migration_txid INTO active_version,migration_owner
    FROM public.household_domain_versions v WHERE v.household_id = target_hid FOR SHARE;
  IF NOT FOUND OR active_version IS DISTINCT FROM 1 OR
     (migration_owner IS NOT NULL AND migration_owner IS DISTINCT FROM pg_current_xact_id()) THEN
    RAISE EXCEPTION 'DOMAIN-01: household write requires a compatible domain version' USING ERRCODE = '55000';
  END IF;
  IF TG_TABLE_NAME = 'household_items' AND TG_OP <> 'DELETE' THEN
    IF NEW.kind IN ('product','stock_batch','recipe','cooked_batch') AND migration_owner IS NULL THEN
      RAISE EXCEPTION 'DOMAIN-01: new domain kind requires cutover' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;

-- Keep BUG-01 behavior for ordinary legacy writes. The cutover holds the
-- household lock itself and validates the whole target package instead.
CREATE OR REPLACE FUNCTION public._lock_shopping_decision_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  old_hid uuid;
  new_hid uuid;
  target_hid uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN target_hid := OLD.household_id;
  ELSE target_hid := NEW.household_id; END IF;
  IF EXISTS (SELECT 1 FROM public.household_domain_versions v WHERE v.household_id = target_hid
    AND v.domain_version = 1 AND v.migration_txid = pg_current_xact_id()) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_OP <> 'INSERT' THEN
    IF OLD.kind IN ('stock','meal','cook','shopping') THEN old_hid := OLD.household_id; END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    IF NEW.kind IN ('stock','meal','cook','shopping') THEN new_hid := NEW.household_id; END IF;
  END IF;
  FOR target_hid IN SELECT DISTINCT h FROM unnest(ARRAY[old_hid,new_hid]) AS x(h)
    WHERE h IS NOT NULL ORDER BY h
  LOOP
    PERFORM 1 FROM public.households WHERE id = target_hid FOR NO KEY UPDATE NOWAIT;
  END LOOP;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.kind = 'shopping' AND public._is_automatic_shopping_decision(OLD.data)
      AND OLD.data->'invalidated' = 'true'::jsonb
      AND NEW.data->'invalidated' IS DISTINCT FROM 'true'::jsonb THEN
      IF NEW.kind <> 'shopping' OR NEW.household_id <> OLD.household_id OR NEW.id <> OLD.id
        OR NEW.data->>'id' IS DISTINCT FROM NEW.id
        OR NEW.id IS DISTINCT FROM 'check:' || (NEW.data->>'checkedFor')
        OR NOT public._is_automatic_shopping_decision(NEW.data)
        OR coalesce(NEW.data->>'decisionToken', '') = ''
        OR NEW.data->>'decisionToken' IS NOT DISTINCT FROM OLD.data->>'decisionToken' THEN
        RAISE EXCEPTION 'Shopping decision was invalidated; check again' USING ERRCODE = '22023';
      END IF;
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    IF NEW.kind = 'shopping' AND public._is_automatic_shopping_decision(NEW.data)
      AND NEW.id = 'check:' || (NEW.data->>'checkedFor')
      AND NEW.data->'invalidated' IS DISTINCT FROM 'true'::jsonb
      AND NEW.data ? 'decisionToken' THEN
      IF jsonb_typeof(NEW.data->'decisionToken') IS DISTINCT FROM 'string'
        OR btrim(coalesce(NEW.data->>'decisionToken', '')) = ''
        OR NEW.id IS DISTINCT FROM NEW.data->>'id'
        OR NOT public._shopping_decision_valid(NEW.household_id, NEW.data) THEN
        RAISE EXCEPTION 'Shopping requirement changed; check again' USING ERRCODE = '22023';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END
$$;

-- Deferred legacy reconciliation must not run against converted rows.
-- A future migration must implement the v2 requirement reconciliation.
CREATE OR REPLACE FUNCTION public._reconcile_shopping_decisions()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  old_hid uuid;
  new_hid uuid;
  target_hid uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.household_id = NEW.household_id AND OLD.id = NEW.id AND OLD.kind = NEW.kind THEN
      IF NEW.kind = 'stock' AND OLD.seq = NEW.seq
        AND OLD.data->'name' IS NOT DISTINCT FROM NEW.data->'name'
        AND OLD.data->'unit' IS NOT DISTINCT FROM NEW.data->'unit'
        AND OLD.data->'closed' IS NOT DISTINCT FROM NEW.data->'closed'
        AND OLD.data->'opened' IS NOT DISTINCT FROM NEW.data->'opened'
        AND OLD.data->'min' IS NOT DISTINCT FROM NEW.data->'min' THEN RETURN NULL;
      END IF;
      IF NEW.kind = 'meal' AND OLD.data->'ingredients' IS NOT DISTINCT FROM NEW.data->'ingredients' THEN RETURN NULL; END IF;
      IF NEW.kind = 'cook' AND OLD.data->'mealId' IS NOT DISTINCT FROM NEW.data->'mealId' THEN RETURN NULL; END IF;
    END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    IF OLD.kind IN ('stock','meal','cook') THEN old_hid := OLD.household_id; END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    IF NEW.kind IN ('stock','meal','cook') OR
      (NEW.kind = 'shopping' AND NEW.id = 'dismiss:' || (NEW.data->>'dismissalFor')) THEN
      new_hid := NEW.household_id;
    END IF;
  END IF;
  FOR target_hid IN SELECT DISTINCT h FROM unnest(ARRAY[old_hid,new_hid]) AS x(h)
    WHERE h IS NOT NULL ORDER BY h
  LOOP
    IF NOT EXISTS (SELECT 1 FROM public.household_domain_versions v WHERE v.household_id = target_hid
      AND v.domain_version = 1 AND v.migration_txid IS NULL) THEN CONTINUE; END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.household_items i
      WHERE i.household_id = target_hid AND i.kind = 'shopping'
        AND public._is_automatic_shopping_decision(i.data)
        AND i.data->'invalidated' IS DISTINCT FROM 'true'::jsonb
    ) THEN CONTINUE; END IF;
    WITH requirements AS MATERIALIZED (
      SELECT * FROM public._shopping_requirements_for_checks(target_hid)
    )
    UPDATE public.household_items i
    SET data = jsonb_set(i.data, '{invalidated}', 'true'::jsonb), client = NULL
    WHERE i.household_id = target_hid AND i.kind = 'shopping'
      AND public._is_automatic_shopping_decision(i.data)
      AND i.data->'invalidated' IS DISTINCT FROM 'true'::jsonb
      AND NOT EXISTS (
        SELECT 1 FROM requirements r
        WHERE r.requirement_id = coalesce(i.data->>'checkedFor', i.data->>'id')
          AND public._shopping_number(i.data->'qty', 0) >= r.quantity
          AND (i.data->>'unit') IS NOT DISTINCT FROM r.unit_name
          AND NOT EXISTS (
            SELECT 1 FROM public.household_items d
            WHERE d.household_id = target_hid AND d.kind = 'shopping'
              AND d.id = 'dismiss:' || r.requirement_id
              AND d.data->>'dismissalFor' = r.requirement_id
              AND public._shopping_number(d.data->'dismissedUntil', 0)
                > extract(epoch FROM statement_timestamp()) * 1000
          )
      );
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE FUNCTION public._apply_domain_migration(p_household_id uuid,p_package jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp SET timezone = 'UTC' AS $function$
DECLARE
  active_version integer;
  migration_owner xid8;
  prior public.household_domain_migrations%ROWTYPE;
  actual_rows jsonb;
  expected_rows jsonb;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'DOMAIN-01: cutover requires read committed isolation' USING ERRCODE = '25001';
  END IF;
  IF p_household_id IS NULL OR jsonb_typeof(p_package) IS DISTINCT FROM 'object'
    OR p_package->>'householdId' IS DISTINCT FROM p_household_id::text
    OR p_package->'sourceVersion' IS DISTINCT FROM '1'::jsonb
    OR p_package->'targetVersion' IS DISTINCT FROM '2'::jsonb THEN
    RAISE EXCEPTION 'DOMAIN-01: invalid migration request' USING ERRCODE = '22023';
  END IF;
  -- NOWAIT on every acquired lock avoids inversion with legacy RPCs that
  -- already hold a household or item lock. Retry the whole transaction.
  SELECT v.domain_version,v.migration_txid INTO active_version,migration_owner
    FROM public.household_domain_versions v WHERE v.household_id = p_household_id FOR UPDATE NOWAIT;
  IF NOT FOUND OR migration_owner IS NOT NULL THEN
    RAISE EXCEPTION 'DOMAIN-01: missing or busy version marker' USING ERRCODE = '55000';
  END IF;
  IF active_version = 2 THEN
    SELECT * INTO prior FROM public.household_domain_migrations
      WHERE household_id = p_household_id AND target_version = 2;
    IF NOT FOUND OR prior.source_snapshot IS DISTINCT FROM p_package->'sourceSnapshot'
      OR prior.mappings IS DISTINCT FROM p_package->'mappings'
      OR prior.target_rows IS NULL OR prior.target_rows IS DISTINCT FROM p_package->'targetRows' THEN
      RAISE EXCEPTION 'DOMAIN-01: conflicting migration retry' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('householdId',p_household_id,'domainVersion',2,'replayed',true);
  END IF;
  PERFORM 1 FROM public.households WHERE id = p_household_id FOR NO KEY UPDATE NOWAIT;
  IF NOT FOUND THEN RAISE EXCEPTION 'DOMAIN-01: unknown household' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.household_items WHERE household_id = p_household_id ORDER BY id COLLATE "C" FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.household_data WHERE household_id = p_household_id FOR UPDATE NOWAIT;
  PERFORM public._validate_domain_migration_details(p_household_id,p_package);
  UPDATE public.household_domain_versions SET migration_txid = pg_current_xact_id() WHERE household_id = p_household_id;

  -- Retain existing primary keys, sequence values and creation timestamps.
  UPDATE public.household_items i SET kind = r.value->>'kind',data = r.value->'data',client = NULL
    FROM jsonb_array_elements(p_package->'targetRows') AS r(value)
    WHERE i.household_id = p_household_id AND i.id = r.value->>'id'
      AND (i.kind IS DISTINCT FROM r.value->>'kind' OR i.data IS DISTINCT FROM r.value->'data');
  INSERT INTO public.household_items(household_id,id,kind,data)
    SELECT p_household_id,r.value->>'id',r.value->>'kind',r.value->'data'
    FROM jsonb_array_elements(p_package->'targetRows') AS r(value)
    WHERE NOT EXISTS (SELECT 1 FROM public.household_items i WHERE i.household_id = p_household_id AND i.id = r.value->>'id');
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'kind',kind,'data',data) ORDER BY id COLLATE "C"),'[]'::jsonb)
    INTO actual_rows FROM public.household_items WHERE household_id = p_household_id;
  SELECT coalesce(jsonb_agg(value ORDER BY (value->>'id') COLLATE "C"),'[]'::jsonb)
    INTO expected_rows FROM jsonb_array_elements(p_package->'targetRows');
  IF actual_rows IS DISTINCT FROM expected_rows THEN
    RAISE EXCEPTION 'DOMAIN-01: written rows differ from validated target' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.household_domain_migrations(household_id,source_version,target_version,source_snapshot,mappings,target_rows)
    VALUES(p_household_id,1,2,p_package->'sourceSnapshot',p_package->'mappings',p_package->'targetRows');
  UPDATE public.household_domain_versions SET domain_version = 2,migration_txid = NULL WHERE household_id = p_household_id;
  RETURN jsonb_build_object('householdId',p_household_id,'domainVersion',2,'replayed',false);
END;
$function$;

REVOKE ALL ON FUNCTION public._apply_domain_migration(uuid,jsonb),public._guard_household_domain_write(),
  public._lock_shopping_decision_write(),public._reconcile_shopping_decisions()
  FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
