-- Dormant settings cutoff for the three exact non-worker settings writes.
-- Existing legacy signatures/ACLs and unmarked behavior remain intact.
-- Typed facades remain INVOKER and delegate only to fixed private scoped
-- definers. Common unchecked INVOKER bodies have no API execute grants.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path=pg_catalog,pg_temp;
LOCK TABLE squiroo_mutation.strict_stock_homes,squiroo_mutation.stock_scopes,public.household_food_budget,public.active_promotions,public.inventory_restock_email_preferences IN ACCESS EXCLUSIVE MODE;
DO $pre$
DECLARE target regprocedure; definer boolean; expected_hash text; role_name text; tbl regclass;
BEGIN
  IF EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes)
    OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes) THEN RAISE EXCEPTION 'Settings cutoff requires dormant scope registries'; END IF;
  FOR tbl IN VALUES ('public.household_food_budget'::regclass),('public.active_promotions'::regclass),('public.inventory_restock_email_preferences'::regclass)
  LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=tbl AND relrowsecurity AND NOT relforcerowsecurity AND relowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)) THEN RAISE EXCEPTION 'Unexpected settings table owner or RLS: %',tbl; END IF;
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
      IF has_table_privilege(role_name,tbl,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN RAISE EXCEPTION 'Unexpected settings direct DML: % %',role_name,tbl; END IF;
    END LOOP;
  END LOOP;
  FOR target,definer,expected_hash IN VALUES
    ('squiroo_mutation.lock_scope(uuid,uuid,uuid)'::regprocedure,true,'857efc0e158c4af334ed527e2d1e92e4e44ba87ed1783473a0647b6f00677dad'),
    ('public.save_household_food_budget(uuid,integer,jsonb)'::regprocedure,true,'592c1cbb02d80db7f0b1bc63f91b4a77aee93a7c51850d004576ae180f6afa70'),
    ('public.membership_save_household_food_budget(uuid,uuid,integer,jsonb)'::regprocedure,false,'9de666fe0a303666c9ea39310d49bf825a1c4643a7adbdf0e021535fbb5997ed'),
    ('public.save_active_promotion(uuid,uuid,integer,jsonb)'::regprocedure,true,'6090b2a07545b6bb4e100d3d11a03424b84159cfb45d995122e1739d98c2c1d6'),
    ('public.membership_save_active_promotion(uuid,uuid,uuid,integer,jsonb)'::regprocedure,false,'9889a90f2fd01d44d1895e85fca75c6c881fe0b16c23d936eb4ecec791fecbde'),
    ('public.set_restock_email_preference(uuid,boolean)'::regprocedure,true,'9394baaca2d11584615a6beda37c69a66263247415ba0977729ac9efae99d968'),
    ('public.membership_set_restock_email_preference(uuid,uuid,boolean)'::regprocedure,false,'bdacb4983360a69ab7e42e3703faa741dd1db54f45d42f87cdd840de9832fe2c')

  LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=target AND prosecdef=definer
      AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)
      AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']::text[]
      AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=expected_hash)
      OR NOT has_function_privilege('authenticated',target,'EXECUTE')
      OR has_function_privilege('anon',target,'EXECUTE') OR has_function_privilege('service_role',target,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected settings function source or grants: %',target;
    END IF;
  END LOOP;
END $pre$;
CREATE FUNCTION squiroo_mutation.save_household_food_budget_internal(p_household_id uuid,p_expected_revision integer,p_settings jsonb,p_scoped boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  old_revision integer;
  old_settings jsonb;
  entry record;
  item jsonb;
  seen text[];
  amount numeric;
  date_value text;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=p_household_id AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
  IF p_scoped IS DISTINCT FROM true AND EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes WHERE household_id=p_household_id) THEN
    RAISE EXCEPTION 'Scoped settings required' USING ERRCODE='42501';
  END IF;

  IF p_expected_revision IS NULL OR p_expected_revision<0
    OR jsonb_typeof(p_settings) IS DISTINCT FROM 'object'
    OR NOT p_settings ?& ARRAY['monthly','mealCents','basket','waste']
    OR p_settings-ARRAY['monthly','mealCents','basket','waste','classification']<>'{}'::jsonb
    OR octet_length(p_settings::text)>262144
    OR jsonb_typeof(p_settings->'monthly') IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_settings->'basket') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_settings->'waste') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_settings->'mealCents') NOT IN ('number','null')
  THEN RAISE EXCEPTION 'Invalid food budget' USING ERRCODE='22023'; END IF;

  IF p_settings ? 'classification' THEN
    IF jsonb_typeof(p_settings->'classification') IS DISTINCT FROM 'object'
      OR NOT (p_settings->'classification') ?& ARRAY['categories','expenses']
      OR (p_settings->'classification')-ARRAY['categories','expenses']<>'{}'::jsonb
      OR jsonb_typeof(p_settings->'classification'->'categories') IS DISTINCT FROM 'object'
      OR jsonb_typeof(p_settings->'classification'->'expenses') IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Invalid expense classification' USING ERRCODE='22023';
    END IF;
    FOR entry IN SELECT key,value FROM jsonb_each(p_settings->'classification'->'categories')
      UNION ALL SELECT key,value FROM jsonb_each(p_settings->'classification'->'expenses') LOOP
      IF length(entry.key) NOT BETWEEN 1 AND 1000 OR jsonb_typeof(entry.value) IS DISTINCT FROM 'string'
        OR (entry.value #>> '{}') NOT IN ('food','pets','household','other') THEN
        RAISE EXCEPTION 'Invalid expense classification entry' USING ERRCODE='22023';
      END IF;
    END LOOP;
  END IF;

  FOR entry IN SELECT key,value FROM jsonb_each(p_settings->'monthly') LOOP
    IF entry.key !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'
      OR jsonb_typeof(entry.value) IS DISTINCT FROM 'number'
    THEN RAISE EXCEPTION 'Invalid budget month' USING ERRCODE='22023'; END IF;
    amount := (entry.value::text)::numeric;
    IF amount<0 OR amount>999999999 OR trunc(amount)<>amount THEN
      RAISE EXCEPTION 'Invalid budget amount' USING ERRCODE='22023';
    END IF;
  END LOOP;
  IF p_settings->'mealCents'<>'null'::jsonb THEN
    amount := (p_settings->>'mealCents')::numeric;
    IF amount<0 OR amount>999999999 OR trunc(amount)<>amount THEN
      RAISE EXCEPTION 'Invalid comparable meal amount' USING ERRCODE='22023';
    END IF;
  END IF;
  IF jsonb_array_length(p_settings->'basket')>30 OR jsonb_array_length(p_settings->'waste')>500 THEN
    RAISE EXCEPTION 'Too many budget entries' USING ERRCODE='22023';
  END IF;
  seen := ARRAY[]::text[];
  FOR item IN SELECT value FROM jsonb_array_elements(p_settings->'basket') LOOP
    IF jsonb_typeof(item) IS DISTINCT FROM 'object'
      OR NOT item ?& ARRAY['productId','name','quantity','unit']
      OR item-ARRAY['productId','name','quantity','unit']<>'{}'::jsonb
      OR jsonb_typeof(item->'productId') IS DISTINCT FROM 'string'
      OR item->>'productId' !~ '^product-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      OR jsonb_typeof(item->'name') IS DISTINCT FROM 'string'
      OR length(btrim(item->>'name')) NOT BETWEEN 1 AND 200
      OR jsonb_typeof(item->'unit') IS DISTINCT FROM 'string'
      OR item->>'unit' NOT IN ('g','ml','pieces')
      OR jsonb_typeof(item->'quantity') IS DISTINCT FROM 'number'
      OR item->>'productId'=ANY(seen)
    THEN RAISE EXCEPTION 'Invalid basket entry' USING ERRCODE='22023'; END IF;
    amount := (item->>'quantity')::numeric;
    IF amount<=0 OR amount>1000000000 OR (item->>'unit'='pieces' AND trunc(amount)<>amount) THEN
      RAISE EXCEPTION 'Invalid basket quantity' USING ERRCODE='22023';
    END IF;
    seen := array_append(seen,item->>'productId');
  END LOOP;
  seen := ARRAY[]::text[];
  FOR item IN SELECT value FROM jsonb_array_elements(p_settings->'waste') LOOP
    IF jsonb_typeof(item) IS DISTINCT FROM 'object'
      OR NOT item ?& ARRAY['id','productId','name','quantity','unit','date']
      OR item-ARRAY['id','productId','name','quantity','unit','date']<>'{}'::jsonb
      OR jsonb_typeof(item->'id') IS DISTINCT FROM 'string'
      OR item->>'id' !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      OR jsonb_typeof(item->'productId') IS DISTINCT FROM 'string'
      OR item->>'productId' !~ '^product-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      OR jsonb_typeof(item->'name') IS DISTINCT FROM 'string'
      OR length(btrim(item->>'name')) NOT BETWEEN 1 AND 200
      OR jsonb_typeof(item->'unit') IS DISTINCT FROM 'string'
      OR item->>'unit' NOT IN ('g','ml','pieces')
      OR jsonb_typeof(item->'quantity') IS DISTINCT FROM 'number'
      OR jsonb_typeof(item->'date') IS DISTINCT FROM 'string'
      OR item->>'id'=ANY(seen)
    THEN RAISE EXCEPTION 'Invalid waste entry' USING ERRCODE='22023'; END IF;
    amount := (item->>'quantity')::numeric;
    IF amount<=0 OR amount>1000000000 OR (item->>'unit'='pieces' AND trunc(amount)<>amount) THEN
      RAISE EXCEPTION 'Invalid waste quantity' USING ERRCODE='22023';
    END IF;
    date_value := item->>'date';
    IF date_value !~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$' THEN
      RAISE EXCEPTION 'Invalid waste date' USING ERRCODE='22023';
    END IF;
    IF to_char(date_value::date,'YYYY-MM-DD')<>date_value THEN
      RAISE EXCEPTION 'Invalid waste date' USING ERRCODE='22023';
    END IF;
    seen := array_append(seen,item->>'id');
  END LOOP;

  SELECT revision,settings INTO old_revision,old_settings
    FROM public.household_food_budget WHERE household_id=p_household_id FOR UPDATE;
  -- Older app versions omit classification. Preserve that sidecar on a
  -- compatible write so rolling back the frontend never deletes classifications.
  IF NOT p_settings ? 'classification' AND old_settings ? 'classification' THEN
    p_settings := jsonb_set(p_settings, '{classification}', old_settings->'classification');
  END IF;
  IF octet_length(p_settings::text)>262144 THEN
    RAISE EXCEPTION 'Invalid food budget' USING ERRCODE='22023';
  END IF;
  old_revision := coalesce(old_revision,0);
  IF old_revision<>p_expected_revision THEN
    -- A repeated identical write after loss of acknowledgement is safe.
    IF old_settings IS NOT DISTINCT FROM p_settings THEN
      RETURN jsonb_build_object('revision',old_revision,'settings',old_settings);
    END IF;
    RAISE EXCEPTION 'Budget changed; reload settings' USING ERRCODE='PT409';
  END IF;
  INSERT INTO public.household_food_budget (household_id,revision,settings)
    VALUES(p_household_id,old_revision+1,p_settings)
    ON CONFLICT(household_id) DO UPDATE SET revision=EXCLUDED.revision,settings=EXCLUDED.settings;
  RETURN jsonb_build_object('revision',old_revision+1,'settings',p_settings);
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.save_household_food_budget_internal(uuid,integer,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.save_household_food_budget(p_household_id uuid,p_expected_revision integer,p_settings jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  RETURN squiroo_mutation.save_household_food_budget_internal(p_household_id,p_expected_revision,p_settings,false);
END;
$$;
CREATE FUNCTION squiroo_mutation.save_household_food_budget_internal_scoped(p_household_id uuid,p_membership_id uuid,p_expected_revision integer,p_settings jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL);
  RETURN squiroo_mutation.save_household_food_budget_internal(p_household_id,p_expected_revision,p_settings,true);
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.save_household_food_budget_internal_scoped(uuid,uuid,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION squiroo_mutation.save_household_food_budget_internal_scoped(uuid,uuid,integer,jsonb) TO authenticated;
CREATE OR REPLACE FUNCTION public.membership_save_household_food_budget(p_household_id uuid,p_membership_id uuid,p_expected_revision integer,p_settings jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  RETURN squiroo_mutation.save_household_food_budget_internal_scoped(p_household_id,p_membership_id,p_expected_revision,p_settings);
END;
$$;

CREATE FUNCTION squiroo_mutation.save_active_promotion_internal(p_household_id uuid,p_id uuid,p_expected_revision integer,p_data jsonb,p_scoped boolean)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  old_revision integer;
  old_data jsonb;
  product jsonb;
  observed date;
  starts date;
  ends date;
  size_value numeric;
  price_value numeric;
BEGIN
  IF auth.uid() IS NULL OR p_id IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=auth.uid() FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_storage_contracts WHERE household_id=p_household_id AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
  IF p_scoped IS DISTINCT FROM true AND EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes WHERE household_id=p_household_id) THEN
    RAISE EXCEPTION 'Scoped settings required' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR NOT p_data ?& ARRAY['productId','shop','date','amountCents','size','unit','validFrom','validUntil','source','active']
    OR p_data-ARRAY['productId','shop','date','amountCents','size','unit','validFrom','validUntil','source','active']<>'{}'::jsonb
    OR jsonb_typeof(p_data->'productId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_data->'shop') IS DISTINCT FROM 'string' OR length(btrim(p_data->>'shop')) NOT BETWEEN 1 AND 120 OR lower(btrim(p_data->>'shop'))='andere'
    OR jsonb_typeof(p_data->'source') IS DISTINCT FROM 'string' OR length(btrim(p_data->>'source')) NOT BETWEEN 1 AND 300
    OR p_data->>'shop' ~ '[[:cntrl:]]' OR p_data->>'source' ~ '[[:cntrl:]]'
    OR p_data->>'shop' IS DISTINCT FROM btrim(p_data->>'shop',U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
    OR p_data->>'source' IS DISTINCT FROM btrim(p_data->>'source',U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
    OR jsonb_typeof(p_data->'unit') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_data->'date') IS DISTINCT FROM 'string' OR jsonb_typeof(p_data->'validFrom') IS DISTINCT FROM 'string' OR jsonb_typeof(p_data->'validUntil') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_data->'size') IS DISTINCT FROM 'number' OR jsonb_typeof(p_data->'amountCents') IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_data->'active') IS DISTINCT FROM 'boolean'
    OR p_data->>'unit' IS NULL OR p_data->>'unit' NOT IN ('g','ml','pieces')
    OR coalesce(p_data->>'date','') !~ '^[1-9]\d{3}-\d{2}-\d{2}$'
    OR coalesce(p_data->>'validFrom','') !~ '^[1-9]\d{3}-\d{2}-\d{2}$'
    OR coalesce(p_data->>'validUntil','') !~ '^[1-9]\d{3}-\d{2}-\d{2}$'
  THEN RAISE EXCEPTION 'Invalid promotion' USING ERRCODE='22023'; END IF;
  observed:=(p_data->>'date')::date; starts:=(p_data->>'validFrom')::date; ends:=(p_data->>'validUntil')::date;
  IF starts>ends OR observed>ends OR observed>(now() AT TIME ZONE 'Europe/Berlin')::date THEN
    RAISE EXCEPTION 'Invalid promotion dates' USING ERRCODE='22023'; END IF;
  size_value:=public._inventory_number(p_data->'size',1000000000,p_data->>'unit'='pieces');
  price_value:=public._inventory_number(p_data->'amountCents',999999999,true);
  IF size_value<0.000001 OR price_value<=0 THEN RAISE EXCEPTION 'Invalid promotion quantity' USING ERRCODE='22023'; END IF;
  SELECT data INTO product FROM public.household_items WHERE household_id=p_household_id AND kind='product' AND id=p_data->>'productId' FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown product' USING ERRCODE='PT409'; END IF;
  SELECT revision,data INTO old_revision,old_data FROM public.active_promotions WHERE household_id=p_household_id AND id=p_id;
  IF p_expected_revision>=0 AND old_revision=p_expected_revision+1 AND old_data IS NOT DISTINCT FROM p_data THEN RETURN old_revision; END IF;
  IF p_expected_revision IS DISTINCT FROM coalesce(old_revision,0) THEN
    RAISE EXCEPTION 'Promotion changed' USING ERRCODE='PT409'; END IF;
  INSERT INTO public.active_promotions VALUES(p_household_id,p_id,p_data->>'productId',coalesce(old_revision,0)+1,p_data)
  ON CONFLICT(household_id,id) DO UPDATE SET data=excluded.data,revision=excluded.revision,product_id=excluded.product_id;
  RETURN coalesce(old_revision,0)+1;
END $$;
REVOKE ALL ON FUNCTION squiroo_mutation.save_active_promotion_internal(uuid,uuid,integer,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.save_active_promotion(p_household_id uuid,p_id uuid,p_expected_revision integer,p_data jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  RETURN squiroo_mutation.save_active_promotion_internal(p_household_id,p_id,p_expected_revision,p_data,false);
END;
$$;
CREATE FUNCTION squiroo_mutation.save_active_promotion_internal_scoped(p_household_id uuid,p_membership_id uuid,p_id uuid,p_expected_revision integer,p_data jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL);
  RETURN squiroo_mutation.save_active_promotion_internal(p_household_id,p_id,p_expected_revision,p_data,true);
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.save_active_promotion_internal_scoped(uuid,uuid,uuid,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION squiroo_mutation.save_active_promotion_internal_scoped(uuid,uuid,uuid,integer,jsonb) TO authenticated;
CREATE OR REPLACE FUNCTION public.membership_save_active_promotion(p_household_id uuid,p_membership_id uuid,p_id uuid,p_expected_revision integer,p_data jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  RETURN squiroo_mutation.save_active_promotion_internal_scoped(p_household_id,p_membership_id,p_id,p_expected_revision,p_data);
END;
$$;

CREATE FUNCTION squiroo_mutation.set_restock_email_preference_internal(p_household_id uuid,p_enabled boolean,p_scoped boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid := auth.uid();
BEGIN
  IF actor IS NULL OR p_enabled IS NULL THEN RAISE EXCEPTION 'Invalid preference' USING ERRCODE='22023'; END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id=p_household_id AND m.user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  -- Keep legacy preference semantics (including V1 and paused contracts),
  -- but serialize with a future coordinated marker cutover.
  PERFORM 1 FROM public.household_storage_contracts WHERE household_id=p_household_id FOR SHARE;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
  IF p_scoped IS DISTINCT FROM true AND EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes WHERE household_id=p_household_id) THEN
    RAISE EXCEPTION 'Scoped settings required' USING ERRCODE='42501';
  END IF;
  IF p_enabled AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=actor AND u.email_confirmed_at IS NOT NULL AND nullif(btrim(u.email),'') IS NOT NULL) THEN
    RAISE EXCEPTION 'Verified email required' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.inventory_restock_email_preferences(household_id,user_id,enabled) VALUES(p_household_id,actor,p_enabled)
    ON CONFLICT (household_id,user_id) DO UPDATE SET enabled=excluded.enabled,updated_at=clock_timestamp();
  RETURN public.get_restock_email_preference(p_household_id);
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.set_restock_email_preference_internal(uuid,boolean,boolean) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.set_restock_email_preference(p_household_id uuid,p_enabled boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  RETURN squiroo_mutation.set_restock_email_preference_internal(p_household_id,p_enabled,false);
END;
$$;
CREATE FUNCTION squiroo_mutation.set_restock_email_preference_internal_scoped(p_household_id uuid,p_membership_id uuid,p_enabled boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL);
  RETURN squiroo_mutation.set_restock_email_preference_internal(p_household_id,p_enabled,true);
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.set_restock_email_preference_internal_scoped(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION squiroo_mutation.set_restock_email_preference_internal_scoped(uuid,uuid,boolean) TO authenticated;
CREATE OR REPLACE FUNCTION public.membership_set_restock_email_preference(p_household_id uuid,p_membership_id uuid,p_enabled boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  RETURN squiroo_mutation.set_restock_email_preference_internal_scoped(p_household_id,p_membership_id,p_enabled);
END;
$$;
DO $post$
DECLARE target regprocedure; definer boolean; auth_exec boolean; expected_hash text;
BEGIN
  FOR target,definer,auth_exec,expected_hash IN VALUES
    ('public.save_household_food_budget(uuid,integer,jsonb)'::regprocedure,true,true,'4566bce809af12a877e425dcf251b2265eecd74e35fef5aa5879c41f6ebf7fe8'),
    ('public.membership_save_household_food_budget(uuid,uuid,integer,jsonb)'::regprocedure,false,true,'5dfe13f66d968e1d3745790df80dd28190580ac04dcc86f6a2cff9f0d4d6c0ca'),
    ('squiroo_mutation.save_household_food_budget_internal_scoped(uuid,uuid,integer,jsonb)'::regprocedure,true,true,'dd043ca44ff2ea3ecd71fa26459af51a04785e451cce47eda8f5b7a5e83ae21b'),
    ('squiroo_mutation.save_household_food_budget_internal(uuid,integer,jsonb,boolean)'::regprocedure,false,false,'13eaa0bef3ac90e1b67545a5eeeebf7e8db198e1031b3f1f31acec4a8f0ca664'),
    ('public.save_active_promotion(uuid,uuid,integer,jsonb)'::regprocedure,true,true,'65b0bdcc54c1940f0e53d0d40b3bbcd7f2aa702a6f9779853036812659cce5ea'),
    ('public.membership_save_active_promotion(uuid,uuid,uuid,integer,jsonb)'::regprocedure,false,true,'065dbd615a980fcc0f3fae8678d2a0939252ed005795cbaba4d0c7f6b8f7d44d'),
    ('squiroo_mutation.save_active_promotion_internal_scoped(uuid,uuid,uuid,integer,jsonb)'::regprocedure,true,true,'af9eca69f17830b7607f569d8ea97a34c6a28da9a3a53470a5899e05b2ace516'),
    ('squiroo_mutation.save_active_promotion_internal(uuid,uuid,integer,jsonb,boolean)'::regprocedure,false,false,'77f9a96154ad061133fce701ce320b3bbf96db459dd2ae5f57cd3c6266977b0f'),
    ('public.set_restock_email_preference(uuid,boolean)'::regprocedure,true,true,'2e81015b32c3a26f616221009565675cb6baaa602f4e9ea765da876ecd71772d'),
    ('public.membership_set_restock_email_preference(uuid,uuid,boolean)'::regprocedure,false,true,'c5ee7008f153c796e035c4e6bfedad799b8208545a66f6cab5174a8f96983c4e'),
    ('squiroo_mutation.set_restock_email_preference_internal_scoped(uuid,uuid,boolean)'::regprocedure,true,true,'5e0e859aec4f420bcef0b6e822a4c74168b944ec5190f33d863423cf540c96bd'),
    ('squiroo_mutation.set_restock_email_preference_internal(uuid,boolean,boolean)'::regprocedure,false,false,'d095609018a7c5ed183715440efcebf0d0d228704d317dc23a5ae80c8dbcf094')
  LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=target AND prosecdef=definer
      AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)
      AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']::text[]
      AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=expected_hash)
      OR has_function_privilege('authenticated',target,'EXECUTE') IS DISTINCT FROM auth_exec
      OR has_function_privilege('anon',target,'EXECUTE') OR has_function_privilege('service_role',target,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected settings function replacement: %',target;
    END IF;
  END LOOP;
END $post$;
COMMIT;
