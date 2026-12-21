-- #208: rename a pantry location without changing its identity or placement.
-- Add RPCs only; no table changes, backfill, or writes at installation time.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Match the existing JavaScript trim/lower-case name comparison. Keep internal
-- whitespace intact and preserve user-entered spelling in the saved name.
CREATE FUNCTION public._pantry_location_trim(value text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, pg_temp AS $$
  SELECT btrim(value, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
$$;

CREATE FUNCTION public._pantry_location_name(row_data jsonb, storage_version integer)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN storage_version = 1 THEN row_data->>'name'
    ELSE coalesce(row_data->>'customName', CASE row_data->>'type'
      WHEN 'cabinet' THEN 'Schrank ' || (row_data->>'number')
      WHEN 'refrigerator' THEN 'Kühlschrank' END) END;
$$;

-- The v1 reader normalizes historical stock and catalog labels. Resolve those
-- exact aliases, including the old normalizer's unit aliases, before updating
-- live references. A new v1 name must survive that reader unchanged.
CREATE FUNCTION public._legacy_pantry_reference_name(value text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE value
    WHEN 'Despensa' THEN 'Schrank 1' WHEN 'Speisekammer' THEN 'Schrank 1'
    WHEN 'Congelador' THEN 'Gefrierschrank' WHEN 'Nevera' THEN 'Kühlschrank'
    WHEN 'Congelador grande' THEN 'Großer Gefrierschrank' WHEN 'Congelador pequeño' THEN 'Kleiner Gefrierschrank'
    WHEN 'paquetes' THEN 'Packungen' WHEN 'latas' THEN 'Dosen' WHEN 'tarros' THEN 'Gläser'
    WHEN 'bolsas' THEN 'Beutel' WHEN 'unidades' THEN 'Stück' WHEN 'cajas' THEN 'Kartons' WHEN 'ud' THEN 'Stk'
    ELSE value END;
$$;

CREATE FUNCTION public._rename_pantry_location(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb, p_version integer
) RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  location_id text := p_payload->>'locationId';
  expected_name text := p_payload->>'expectedName';
  new_name text := p_payload->>'name';
  location_kind text := CASE p_version WHEN 2 THEN 'location' ELSE 'cat' END;
  action_name text := CASE p_version WHEN 2 THEN 'rename_normalized_pantry_location' ELSE 'rename_pantry_location' END;
  location_data jsonb;
  old_name text;
  request_data jsonb;
  prior public.inventory_operations%ROWTYPE;
  receipt jsonb;
  records jsonb;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL OR p_operation_id IS NULL THEN
    RAISE EXCEPTION 'Authentication and operation ID required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=p_household_id AND version=p_version AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
  -- Serialize with the existing atomic inventory and kitchen writers.
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR NOT p_payload ?& ARRAY['locationId','expectedName','name']
    OR p_payload-ARRAY['locationId','expectedName','name'] <> '{}'::jsonb
    OR jsonb_typeof(p_payload->'locationId') IS DISTINCT FROM 'string'
    OR nullif(public._pantry_location_trim(location_id),'') IS NULL
    OR location_id IN ('_other','stock-placement:freezer')
    OR jsonb_typeof(p_payload->'expectedName') IS DISTINCT FROM 'string'
    OR nullif(public._pantry_location_trim(expected_name),'') IS NULL
    OR jsonb_typeof(p_payload->'name') IS DISTINCT FROM 'string'
    OR nullif(public._pantry_location_trim(new_name),'') IS NULL
    OR new_name IS DISTINCT FROM public._pantry_location_trim(new_name) THEN
    RAISE EXCEPTION 'Invalid pantry location rename' USING ERRCODE='22023';
  END IF;

  request_data := jsonb_build_object('action',action_name,'payload',p_payload);
  SELECT * INTO prior FROM public.inventory_operations WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result || '{"replayed":true}'::jsonb;
  END IF;

  SELECT data INTO location_data FROM public.household_items
    WHERE household_id=p_household_id AND kind=location_kind AND id=location_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Location not found' USING ERRCODE='P0002'; END IF;
  old_name := public._pantry_location_name(location_data,p_version);
  IF old_name IS DISTINCT FROM expected_name THEN
    RAISE EXCEPTION 'Location changed; reopen the editor' USING ERRCODE='PT409';
  END IF;
  -- The dedicated freezer location is a marker used by both box writers.
  IF lower(public._pantry_location_trim(old_name))='gefrierschrank'
    OR lower(new_name)='gefrierschrank'
    OR (p_version=1 AND public._legacy_pantry_reference_name(new_name) IS DISTINCT FROM new_name) THEN
    RAISE EXCEPTION 'Reserved pantry location name' USING ERRCODE='22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.household_items
    WHERE household_id=p_household_id AND kind=location_kind AND id<>location_id AND
      (lower(public._pantry_location_trim(public._pantry_location_name(data,p_version)))=lower(new_name)
        OR (p_version=1 AND public._pantry_location_name(data,p_version)=old_name))) THEN
    RAISE EXCEPTION 'Duplicate or ambiguous pantry location' USING ERRCODE='PT409';
  END IF;

  records := jsonb_build_array(jsonb_build_object('id',location_id,'kind',location_kind));
  IF p_version=2 THEN
    INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
      VALUES(p_household_id,pg_current_xact_id());
  END IF;
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  IF new_name IS DISTINCT FROM old_name THEN
    IF p_version=2 THEN
      -- V2 live stock, product defaults, categories and furniture all hold IDs.
      -- Change only the custom display name, retaining the built-in type/number.
      UPDATE public.household_items SET data=jsonb_set(data,'{customName}',to_jsonb(new_name)),client=NULL
        WHERE household_id=p_household_id AND kind='location' AND id=location_id;
      SET CONSTRAINTS ALL IMMEDIATE;
    ELSE
      -- Refuse to silently adopt previously unmatched stock or catalog names.
      IF EXISTS (SELECT 1 FROM public.household_items WHERE household_id=p_household_id AND
        ((kind='stock' AND public._legacy_pantry_reference_name(data->>'location')=new_name) OR
         (kind='catalog' AND public._legacy_pantry_reference_name(data->>'defaultLocation')=new_name))) THEN
        RAISE EXCEPTION 'New name has unresolved live references' USING ERRCODE='PT409';
      END IF;
      UPDATE public.household_items SET data=jsonb_set(data,'{name}',to_jsonb(new_name)),client=NULL
        WHERE household_id=p_household_id AND kind='cat' AND id=location_id;
      WITH changed AS (
        UPDATE public.household_items SET data=jsonb_set(data,'{location}',to_jsonb(new_name)),client=NULL
          WHERE household_id=p_household_id AND kind='stock' AND public._legacy_pantry_reference_name(data->>'location')=old_name
          RETURNING id,kind
      ) SELECT records || coalesce(jsonb_agg(jsonb_build_object('id',id,'kind',kind)),'[]'::jsonb) INTO records FROM changed;
      WITH changed AS (
        UPDATE public.household_items SET data=jsonb_set(data,'{defaultLocation}',to_jsonb(new_name)),client=NULL
          WHERE household_id=p_household_id AND kind='catalog' AND public._legacy_pantry_reference_name(data->>'defaultLocation')=old_name
          RETURNING id,kind
      ) SELECT records || coalesce(jsonb_agg(jsonb_build_object('id',id,'kind',kind)),'[]'::jsonb) INTO records FROM changed;
      SET CONSTRAINTS ALL IMMEDIATE;
    END IF;
  END IF;
  receipt := jsonb_build_object('action',action_name,'replayed',false,'locationId',location_id,'name',new_name,
    'records',records,'used','[]'::jsonb,'missing','[]'::jsonb);
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF p_version=2 THEN
    DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  END IF;
  RETURN receipt;
END;
$$;

CREATE FUNCTION public.rename_pantry_location(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT public._rename_pantry_location(p_household_id,p_operation_id,p_payload,1);
$$;
CREATE FUNCTION public.rename_normalized_pantry_location(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT public._rename_pantry_location(p_household_id,p_operation_id,p_payload,2);
$$;

REVOKE ALL ON FUNCTION public._pantry_location_trim(text), public._pantry_location_name(jsonb,integer),
  public._legacy_pantry_reference_name(text), public._rename_pantry_location(uuid,uuid,jsonb,integer)
  FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.rename_pantry_location(uuid,uuid,jsonb), public.rename_normalized_pantry_location(uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.rename_pantry_location(uuid,uuid,jsonb), public.rename_normalized_pantry_location(uuid,uuid,jsonb)
  TO authenticated;
COMMIT;
