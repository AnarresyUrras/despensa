-- DOMAIN-01 (#70): independently validate converted metadata and references.
-- Private, read-only validation. No new kinds, cutover or API permissions.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;

CREATE FUNCTION public._domain_migration_optional_date(p_value jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
  day_text text;
  checked_date date;
BEGIN
  IF p_value IS NULL OR p_value = 'null'::jsonb OR p_value = '""'::jsonb THEN
    RETURN 'null'::jsonb;
  END IF;
  day_text := p_value #>> '{}';
  IF jsonb_typeof(p_value) <> 'string' OR day_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR left(day_text,4) = '0000' THEN
    RAISE EXCEPTION 'DOMAIN-01: invalid calendar date' USING ERRCODE = '22023';
  END IF;
  BEGIN
    checked_date := make_date(left(day_text,4)::integer,substr(day_text,6,2)::integer,right(day_text,2)::integer);
  EXCEPTION WHEN datetime_field_overflow THEN
    RAISE EXCEPTION 'DOMAIN-01: invalid calendar date' USING ERRCODE = '22023';
  END;
  RETURN p_value;
END;
$function$;

CREATE FUNCTION public._validate_domain_migration_details(p_household_id uuid,p_package jsonb)
RETURNS void LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
  source_rows jsonb;
  target_rows jsonb;
  mappings jsonb;
  source_row jsonb;
  original jsonb;
  actual jsonb;
  expected jsonb;
  batch jsonb;
  physical jsonb;
  mapping jsonb;
  expected_mapping jsonb;
  ingredient jsonb;
  ingredients jsonb;
  id_text text;
  kind_text text;
  unit_text text;
  ref_id text;
  batch_id text;
  name_key text;
  target_ref text;
  matches bigint;
  qty numeric;
  prior_qty numeric;
  medium_qty numeric;
  small_qty numeric;
BEGIN
  PERFORM public._validate_domain_migration_package(p_household_id,p_package);
  source_rows := p_package->'sourceSnapshot'->'rows';
  target_rows := p_package->'targetRows';
  mappings := p_package->'mappings';

  FOR source_row IN SELECT value FROM jsonb_array_elements(source_rows) LOOP
    original := source_row->'data';
    id_text := source_row->>'id';
    kind_text := source_row->>'kind';
    expected := jsonb_set(original,'{id}',to_jsonb(id_text));
    SELECT r->'data' INTO actual FROM jsonb_array_elements(target_rows) AS t(r)
      WHERE r->>'id' = id_text;

    IF kind_text IN ('stock','meal') THEN
      SELECT r INTO mapping FROM jsonb_array_elements(mappings) AS t(r)
        WHERE r->>'legacyKind' = kind_text AND r->>'legacyId' = id_text;
      batch_id := mapping->>'batchId';
      SELECT r->'data' INTO batch FROM jsonb_array_elements(target_rows) AS t(r)
        WHERE r->>'id' = batch_id;
      IF kind_text = 'stock' THEN
        unit_text := CASE original->>'unit'
          WHEN 'paquetes' THEN 'Packungen' WHEN 'latas' THEN 'Dosen'
          WHEN 'tarros' THEN 'Gläser' WHEN 'bolsas' THEN 'Beutel'
          WHEN 'unidades' THEN 'Stück' WHEN 'ud' THEN 'Stück' WHEN 'Stk' THEN 'Stück'
          WHEN 'cajas' THEN 'Kartons' ELSE original->>'unit' END;
        IF unit_text IS NULL OR unit_text NOT IN ('Packungen','Dosen','Gläser','Beutel','Stück','Kartons')
          OR (original ? 'min' AND (jsonb_typeof(original->'min') IS DISTINCT FROM 'number'
            OR (original->>'min')::numeric < 0 OR (original->>'min')::numeric > 9007199254740991
            OR (original->>'min')::numeric <> trunc((original->>'min')::numeric)))
          OR (original ? 'notes' AND jsonb_typeof(original->'notes') IS DISTINCT FROM 'string') THEN
          RAISE EXCEPTION 'DOMAIN-01: invalid stock metadata' USING ERRCODE = '22023';
        END IF;
        expected := (expected - ARRAY['closed','opened','expiry','location','notes','unit','min']) ||
          jsonb_build_object('unit',unit_text,'min',coalesce(original->'min','0'::jsonb));
        physical := jsonb_build_object('expiry',public._domain_migration_optional_date(original->'expiry'),
          'location',nullif(original->>'location',''),'notes',coalesce(original->'notes','""'::jsonb));
        IF batch_id IS NOT NULL AND batch IS DISTINCT FROM (physical || jsonb_build_object(
          'id',batch_id,'productId',id_text,'closed',original->'closed','opened',original->'opened')) THEN
          RAISE EXCEPTION 'DOMAIN-01: stock batch metadata changed' USING ERRCODE = '22023';
        END IF;
      ELSE
        expected := expected - ARRAY['portions','small','date','location','box','frozenOn'];
        physical := jsonb_build_object('preparedOn',public._domain_migration_optional_date(original->'date'),
          'frozenOn',public._domain_migration_optional_date(original->'frozenOn'),
          'location',CASE WHEN batch_id IS NULL THEN original->>'location' ELSE nullif(original->>'location','') END,
          'box',coalesce(nullif(original->'box','null'::jsonb),'""'::jsonb));
        IF batch_id IS NOT NULL AND batch IS DISTINCT FROM (physical || jsonb_build_object(
          'id',batch_id,'recipeId',id_text,'medium',(original->>'portions')::numeric - coalesce((original->>'small')::numeric,0),
          'small',coalesce((original->>'small')::numeric,0))) THEN
          RAISE EXCEPTION 'DOMAIN-01: cooked batch metadata changed' USING ERRCODE = '22023';
        END IF;
        IF original->'ingredients' IS NOT NULL AND original->'ingredients' <> 'null'::jsonb THEN
          IF jsonb_typeof(original->'ingredients') <> 'array' THEN
            RAISE EXCEPTION 'DOMAIN-01: invalid ingredients' USING ERRCODE = '22023';
          END IF;
          ingredients := '[]'::jsonb;
          FOR ingredient IN SELECT value FROM jsonb_array_elements(original->'ingredients') LOOP
            IF jsonb_typeof(ingredient) <> 'object' OR ingredient ? 'productId' THEN
              RAISE EXCEPTION 'DOMAIN-01: invalid legacy ingredient' USING ERRCODE = '22023';
            END IF;
            ref_id := nullif(ingredient->>'stockId','');
            IF ref_id IS NULL THEN
              -- A locale-sensitive mismatch with JavaScript fails closed.
              name_key := lower(btrim(coalesce(ingredient->>'name','')));
              IF name_key <> '' THEN
                SELECT count(*),min(r->>'id') INTO matches,ref_id
                  FROM jsonb_array_elements(target_rows) AS t(r)
                  WHERE r->>'kind' = 'product' AND lower(btrim(r->'data'->>'name')) = name_key;
                IF matches > 1 THEN
                  RAISE EXCEPTION 'DOMAIN-01: ambiguous ingredient' USING ERRCODE = '22023';
                END IF;
              END IF;
            END IF;
            IF ref_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(target_rows) AS t(r)
              WHERE r->>'id' = ref_id AND r->>'kind' = 'product') THEN
              RAISE EXCEPTION 'DOMAIN-01: unresolved ingredient' USING ERRCODE = '22023';
            END IF;
            ingredients := ingredients || jsonb_build_array((ingredient - 'stockId') || jsonb_build_object('productId',ref_id));
          END LOOP;
          expected := jsonb_set(expected,'{ingredients}',ingredients);
        END IF;
      END IF;
      -- Validate storage types even if both source and target contain an invalid value.
      IF (original->'location' IS NOT NULL AND original->'location' <> 'null'::jsonb AND
          (jsonb_typeof(original->'location') <> 'string' OR (original->>'location' <> '' AND btrim(original->>'location') = '')))
        OR (kind_text = 'meal' AND original->'box' IS NOT NULL AND original->'box' <> 'null'::jsonb AND jsonb_typeof(original->'box') <> 'string') THEN
        RAISE EXCEPTION 'DOMAIN-01: invalid physical metadata' USING ERRCODE = '22023';
      END IF;
      expected_mapping := jsonb_build_object('legacyKind',kind_text,'legacyId',id_text,'entityId',id_text,
        'batchId',batch_id,'unallocatedMetadata',CASE WHEN batch_id IS NULL THEN physical ELSE 'null'::jsonb END);
      IF mapping IS DISTINCT FROM expected_mapping THEN
        RAISE EXCEPTION 'DOMAIN-01: migration mapping metadata changed' USING ERRCODE = '22023';
      END IF;
    ELSIF kind_text = 'cook' OR (kind_text = 'plan' AND original->'done' IS DISTINCT FROM 'true'::jsonb) THEN
      ref_id := original->>'mealId';
      IF original ? 'recipeId' OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(target_rows) AS t(r)
        WHERE r->>'id' = ref_id AND r->>'kind' = 'recipe') THEN
        RAISE EXCEPTION 'DOMAIN-01: unresolved recipe reference' USING ERRCODE = '22023';
      END IF;
      expected := (expected - 'mealId') || jsonb_build_object('recipeId',ref_id);
      IF kind_text = 'plan' THEN
        IF original ? 'allocations' OR (original->'done' IS NOT NULL AND original->'done' NOT IN ('null'::jsonb,'false'::jsonb))
          OR public._domain_migration_optional_date(original->'date') = 'null'::jsonb
          OR jsonb_typeof(original->'portions') IS DISTINCT FROM 'number' THEN
          RAISE EXCEPTION 'DOMAIN-01: invalid active reservation' USING ERRCODE = '22023';
        END IF;
        qty := (original->>'portions')::numeric;
        IF qty <= 0 OR qty > 9007199254740991 OR qty <> trunc(qty) THEN
          RAISE EXCEPTION 'DOMAIN-01: invalid reservation quantity' USING ERRCODE = '22023';
        END IF;
        batch_id := 'cooked-batch:legacy:' || ref_id;
        SELECT r->'data' INTO batch FROM jsonb_array_elements(target_rows) AS t(r)
          WHERE r->>'id' = batch_id AND r->>'kind' = 'cooked_batch';
        IF NOT FOUND THEN RAISE EXCEPTION 'DOMAIN-01: missing reservation batch' USING ERRCODE = '22023'; END IF;
        SELECT coalesce(sum((r->'data'->>'portions')::numeric),0) INTO prior_qty
          FROM jsonb_array_elements(source_rows) AS t(r)
          WHERE r->>'kind' = 'plan' AND r->'data'->'done' IS DISTINCT FROM 'true'::jsonb
            AND r->'data'->>'mealId' = ref_id AND ((r->'data'->>'date') COLLATE "C",(r->>'id') COLLATE "C") <
              ((original->>'date') COLLATE "C",id_text COLLATE "C");
        IF prior_qty + qty > (batch->>'medium')::numeric + (batch->>'small')::numeric THEN
          RAISE EXCEPTION 'DOMAIN-01: reservations exceed batch' USING ERRCODE = '22023';
        END IF;
        medium_qty := least(qty,greatest(0,(batch->>'medium')::numeric-prior_qty));
        small_qty := qty-medium_qty;
        expected := expected || jsonb_build_object('allocations',jsonb_build_array(jsonb_build_object(
          'batchId',batch_id,'medium',medium_qty,'small',small_qty)));
      END IF;
    ELSIF kind_text = 'shopping' AND original->'done' IS DISTINCT FROM 'true'::jsonb AND original->'invalidated' IS DISTINCT FROM 'true'::jsonb THEN
      IF original ? 'productId' THEN RAISE EXCEPTION 'DOMAIN-01: unexpected shopping reference' USING ERRCODE = '22023'; END IF;
      ref_id := nullif(original->>'stockId','');
      IF ref_id IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(target_rows) AS t(r) WHERE r->>'id'=ref_id AND r->>'kind'='product') THEN
          RAISE EXCEPTION 'DOMAIN-01: unresolved shopping reference' USING ERRCODE = '22023';
        END IF;
        expected := (expected - 'stockId') || jsonb_build_object('productId',ref_id);
      END IF;
      FOREACH target_ref IN ARRAY ARRAY[id_text,original->>'checkedFor',original->>'dismissalFor'] LOOP
        IF left(target_ref,5) = 'auto:' AND ((ref_id IS NOT NULL AND ref_id <> substr(target_ref,6)) OR NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(target_rows) AS t(r) WHERE r->>'id'=substr(target_ref,6) AND r->>'kind'='product')) THEN
          RAISE EXCEPTION 'DOMAIN-01: inconsistent shopping decision' USING ERRCODE = '22023';
        END IF;
      END LOOP;
    END IF;
    IF actual IS DISTINCT FROM expected THEN
      RAISE EXCEPTION 'DOMAIN-01: converted entity or reference changed (% / %)',kind_text,id_text USING ERRCODE = '22023';
    END IF;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public._domain_migration_optional_date(jsonb),public._validate_domain_migration_details(uuid,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
