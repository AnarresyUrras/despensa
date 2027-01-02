-- Dormant checked consumption-rule and deletion cutoff. No worker changes.
-- The unchecked body is private: only the checked save may propagate trusted scope.
-- Legacy unmarked callers retain the original behavior; strict callers use typed facades.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path=pg_catalog,pg_temp;
LOCK TABLE squiroo_mutation.strict_stock_homes,squiroo_mutation.stock_scopes,public.inventory_consumption_rules IN ACCESS EXCLUSIVE MODE;
DO $dormant$
DECLARE role_name text;
BEGIN
  IF EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes)
    OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes) THEN RAISE EXCEPTION 'Consumption rule cutoff requires dormant scope registries'; END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.inventory_consumption_rules'::regclass AND relrowsecurity
    AND NOT relforcerowsecurity AND relowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)) THEN
    RAISE EXCEPTION 'Unexpected consumption rules table owner or RLS'; END IF;
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_table_privilege(role_name,'public.inventory_consumption_rules','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
      RAISE EXCEPTION 'Unexpected direct consumption rules DML: %',role_name; END IF;
  END LOOP;
END $dormant$;
DO $pre$
DECLARE target regprocedure; definer boolean; auth_exec boolean; expected_hash text; config text[];
BEGIN
  FOR target,definer,auth_exec,expected_hash,config IN VALUES
    ('squiroo_mutation.lock_scope(uuid,uuid,uuid)'::regprocedure,true,true,'857efc0e158c4af334ed527e2d1e92e4e44ba87ed1783473a0647b6f00677dad',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public._process_inventory_consumption(uuid,text,date)'::regprocedure,true,false,'3c6f0759e67a823dc47cc35f5d00700020d6d766b21f40f278ab3c057921c0d6',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public._process_inventory_consumption_and_restock(uuid,text,date)'::regprocedure,true,false,'98dcb281bbe7a7fee3a95f9e3b813f803bc813bc3e55fb9899fd3d14cd5ce2c1',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public.run_daily_inventory_consumption()'::regprocedure,true,false,'c09f69320e87f27ecef8b9730dcbb4700a8d44d5b2e135b10c81be18d4da18b4',ARRAY['search_path=pg_catalog, pg_temp','lock_timeout=2s']::text[]),
    ('public._finish_product_consumption_change(uuid,text,jsonb)'::regprocedure,false,false,'46f8a99af4d918d975b18800658df4243af140ab843833f5e8b914dac788f6d9',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public.save_inventory_consumption_rule(uuid,text,uuid,jsonb)'::regprocedure,true,true,'143a362f4d101c860858cd3f70ff9c09599789b282205bdd04336400eb0ad99a',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public.save_inventory_consumption_rule_checked(uuid,text,text,uuid,jsonb)'::regprocedure,true,true,'18cd2782a59b57a252ab1fee3b85586f7229e6acf51014159a504c6ad105fc70',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public.membership_save_inventory_consumption_rule_checked(uuid,uuid,text,text,uuid,jsonb)'::regprocedure,false,true,'2211412fa788614a1910a45dd82328721f1578899e510820e7eaf0bec124917d',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public.delete_inventory_consumption_rule(uuid,text,uuid)'::regprocedure,true,true,'54c4cf3b114dc1b0fed9b903c4958c28e116f0ff2d855d8feca7f9befbf2f1ec',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public.membership_delete_inventory_consumption_rule(uuid,uuid,text,uuid)'::regprocedure,false,true,'6ac39fffefbc8a99dfa5a2786064a849023d549ad2018a569ca2374ca424b311',ARRAY['search_path=pg_catalog, pg_temp']::text[])
  LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=target AND prosecdef=definer
      AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)
      AND proconfig=config AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=expected_hash)
      OR has_function_privilege('authenticated',target,'EXECUTE') IS DISTINCT FROM auth_exec
      OR has_function_privilege('anon',target,'EXECUTE') OR has_function_privilege('service_role',target,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected consumption rule source or grants: %',target;
    END IF;
  END LOOP;
END $pre$;
CREATE FUNCTION squiroo_mutation.save_consumption_rule_internal(p_household_id uuid,p_stock_id text,p_expected_revision uuid,p_rule jsonb,p_scoped boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  contract public.household_storage_contracts%ROWTYPE;
  owns_marker boolean:=false;
  stock jsonb;
  previous public.inventory_consumption_rules%ROWTYPE;
  saved public.inventory_consumption_rules%ROWTYPE;
  anchor date;
  amount bigint;
  cadence bigint;
  cadence_unit text;
  threshold bigint;
  unit_name text;
  enabled_flag boolean;
  notification_flag boolean;
  as_of date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id = p_household_id AND m.user_id = actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501'; END IF;
  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(p_rule) IS DISTINCT FROM 'object' OR btrim(coalesce(p_stock_id,'')) = '' THEN
    RAISE EXCEPTION 'Invalid consumption rule' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_rule->'startDate') IS DISTINCT FROM 'string'
    OR coalesce(p_rule->>'startDate','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    OR jsonb_typeof(p_rule->'enabled') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(p_rule->'notificationsEnabled') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(p_rule->'intervalUnit') IS DISTINCT FROM 'string'
    OR coalesce(p_rule->>'intervalUnit','') NOT IN ('day','week','month') THEN
    RAISE EXCEPTION 'Invalid consumption rule' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_rule) AS keys(k)
    WHERE k NOT IN ('startDate','quantity','interval','intervalUnit','minimumStock','enabled','notificationsEnabled')) THEN
    RAISE EXCEPTION 'Unknown consumption rule field' USING ERRCODE = '22023';
  END IF;
  BEGIN
    anchor := (p_rule->>'startDate')::date;
  EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'Invalid consumption start date' USING ERRCODE = '22023';
  END;
  IF to_char(anchor,'YYYY-MM-DD') <> p_rule->>'startDate' OR anchor NOT BETWEEN DATE '0001-01-01' AND DATE '9999-12-31' THEN
    RAISE EXCEPTION 'Invalid consumption start date' USING ERRCODE = '22023';
  END IF;
  amount := public._inventory_number(p_rule->'quantity',9007199254740991,true)::bigint;
  cadence := public._inventory_number(p_rule->'interval',9007199254740991,true)::bigint;
  threshold := public._inventory_number(p_rule->'minimumStock',9007199254740991,true)::bigint;
  IF amount = 0 OR cadence = 0 THEN RAISE EXCEPTION 'Invalid consumption quantity or interval' USING ERRCODE = '22023'; END IF;
  cadence_unit := p_rule->>'intervalUnit';
  enabled_flag := (p_rule->>'enabled')::boolean;
  notification_flag := (p_rule->>'notificationsEnabled')::boolean;

  -- Same ordering as inventory workflows: household, stock, then rule.
  SELECT * INTO contract FROM public.household_storage_contracts WHERE household_id=p_household_id FOR SHARE;
  IF FOUND AND contract.writes_paused THEN RAISE EXCEPTION 'Storage writes paused' USING ERRCODE='PT423'; END IF;
  PERFORM 1 FROM public.households h WHERE h.id = p_household_id FOR NO KEY UPDATE;
  IF p_scoped IS DISTINCT FROM true AND EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes WHERE household_id=p_household_id) THEN
    RAISE EXCEPTION 'Scoped consumption rule required' USING ERRCODE='42501';
  END IF;
  IF contract.version=2 AND NOT public._storage_v2_write_authorized(p_household_id) THEN
    INSERT INTO public.household_storage_v2_transactions VALUES(p_household_id,pg_current_xact_id());
    owns_marker:=true;
  END IF;
  SELECT i.data INTO stock FROM public.household_items i
    WHERE i.household_id = p_household_id AND i.id = p_stock_id AND i.kind = 'stock' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stock item not found' USING ERRCODE = 'P0002'; END IF;
  unit_name := public._storage_v2_consumption_view(p_household_id,stock)->>'unit';
  IF btrim(coalesce(unit_name,'')) = '' THEN RAISE EXCEPTION 'Stock unit required' USING ERRCODE = '22023'; END IF;
  SELECT * INTO previous FROM public.inventory_consumption_rules r
    WHERE r.household_id = p_household_id AND r.stock_id = p_stock_id FOR UPDATE;
  IF previous.revision IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'Consumption rule changed; reload before editing' USING ERRCODE = '22023';
  END IF;
  -- Settle the old schedule before changing it, pausing, or rebasing the cursor.
  -- The expected revision was checked before settlement under the same locks.
  IF previous.revision IS NOT NULL THEN
    PERFORM public._process_inventory_consumption(p_household_id,p_stock_id,as_of);
    SELECT * INTO STRICT previous FROM public.inventory_consumption_rules r
      WHERE r.household_id = p_household_id AND r.stock_id = p_stock_id;
  END IF;
  IF previous.revision IS NOT NULL AND previous.start_date = anchor AND previous.quantity = amount
    AND previous.interval_count = cadence AND previous.interval_unit = cadence_unit
    AND previous.minimum_stock = threshold AND previous.stock_unit = unit_name
    AND previous.enabled = enabled_flag AND previous.notifications_enabled = notification_flag THEN
    IF owns_marker THEN
    SET CONSTRAINTS ALL IMMEDIATE;
    DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  END IF;
    RETURN to_jsonb(previous);
  END IF;
  -- First save never deducts historical stock. Preserve the existing cursor on
  -- a threshold-only edit. Schedule/unit/enable changes establish a new baseline.
  INSERT INTO public.inventory_consumption_rules AS r (
    household_id, stock_id, start_date, quantity, interval_count, interval_unit,
    minimum_stock, stock_unit, enabled, notifications_enabled, processed_occurrences
  ) VALUES (
    p_household_id, p_stock_id, anchor, amount, cadence, cadence_unit,
    threshold, unit_name, enabled_flag, notification_flag,
    public._consumption_due_occurrences(anchor,cadence,cadence_unit,as_of)
  ) ON CONFLICT (household_id, stock_id) DO UPDATE SET
    revision = gen_random_uuid(), start_date = excluded.start_date, quantity = excluded.quantity,
    interval_count = excluded.interval_count, interval_unit = excluded.interval_unit,
    minimum_stock = excluded.minimum_stock, stock_unit = excluded.stock_unit,
    enabled = excluded.enabled, notifications_enabled = excluded.notifications_enabled,
    processed_occurrences = CASE
      WHEN r.start_date = excluded.start_date AND r.quantity = excluded.quantity
        AND r.interval_count = excluded.interval_count AND r.interval_unit = excluded.interval_unit
        AND r.stock_unit = excluded.stock_unit AND r.enabled = excluded.enabled
      THEN r.processed_occurrences ELSE excluded.processed_occurrences END,
    updated_at = clock_timestamp()
  RETURNING * INTO saved;
  IF owns_marker THEN
    SET CONSTRAINTS ALL IMMEDIATE;
    DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  END IF;
  RETURN to_jsonb(saved);
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.save_consumption_rule_internal(uuid,text,uuid,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.save_inventory_consumption_rule(p_household_id uuid,p_stock_id text,p_expected_revision uuid,p_rule jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  RETURN squiroo_mutation.save_consumption_rule_internal(p_household_id,p_stock_id,p_expected_revision,p_rule,false);
END;
$$;
CREATE FUNCTION squiroo_mutation.save_consumption_rule_checked_internal(p_household_id uuid,p_stock_id text,p_expected_unit text,p_expected_revision uuid,p_rule jsonb,p_scoped boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  actual_unit text;
  stock jsonb;
  contract public.household_storage_contracts%ROWTYPE;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members m
    WHERE m.household_id = p_household_id AND m.user_id = actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501'; END IF;
  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO contract FROM public.household_storage_contracts WHERE household_id=p_household_id FOR SHARE;
  IF FOUND AND contract.writes_paused THEN RAISE EXCEPTION 'Storage writes paused' USING ERRCODE='PT423'; END IF;
  PERFORM 1 FROM public.households h WHERE h.id = p_household_id FOR NO KEY UPDATE;
  IF p_scoped IS DISTINCT FROM true AND EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes WHERE household_id=p_household_id) THEN
    RAISE EXCEPTION 'Scoped consumption rule required' USING ERRCODE='42501';
  END IF;
  SELECT i.data INTO stock FROM public.household_items i
    WHERE i.household_id = p_household_id AND i.id = p_stock_id AND i.kind = 'stock' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stock item not found' USING ERRCODE = 'P0002'; END IF;
  actual_unit := CASE WHEN contract.version=2
    THEN public._storage_v2_consumption_view(p_household_id,stock)->>'unit'
    ELSE stock->>'unit' END;
  IF btrim(coalesce(p_expected_unit,'')) = '' OR actual_unit IS DISTINCT FROM p_expected_unit THEN
    RAISE EXCEPTION 'Stock unit changed; reload before editing' USING ERRCODE = '22023';
  END IF;
  RETURN squiroo_mutation.save_consumption_rule_internal(p_household_id,p_stock_id,p_expected_revision,p_rule,p_scoped);
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.save_consumption_rule_checked_internal(uuid,text,text,uuid,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.save_inventory_consumption_rule_checked(p_household_id uuid,p_stock_id text,p_expected_unit text,p_expected_revision uuid,p_rule jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  RETURN squiroo_mutation.save_consumption_rule_checked_internal(p_household_id,p_stock_id,p_expected_unit,p_expected_revision,p_rule,false);
END;
$$;
CREATE FUNCTION squiroo_mutation.save_consumption_rule_checked_scoped(p_household_id uuid,p_membership_id uuid,p_stock_id text,p_expected_unit text,p_expected_revision uuid,p_rule jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL);
  RETURN squiroo_mutation.save_consumption_rule_checked_internal(p_household_id,p_stock_id,p_expected_unit,p_expected_revision,p_rule,true);
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.save_consumption_rule_checked_scoped(uuid,uuid,text,text,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION squiroo_mutation.save_consumption_rule_checked_scoped(uuid,uuid,text,text,uuid,jsonb) TO authenticated;
CREATE OR REPLACE FUNCTION public.membership_save_inventory_consumption_rule_checked(p_household_id uuid,p_membership_id uuid,p_stock_id text,p_expected_unit text,p_expected_revision uuid,p_rule jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  RETURN squiroo_mutation.save_consumption_rule_checked_scoped(p_household_id,p_membership_id,p_stock_id,p_expected_unit,p_expected_revision,p_rule);
END;
$$;
CREATE FUNCTION squiroo_mutation.delete_consumption_rule_internal(p_household_id uuid,p_stock_id text,p_expected_revision uuid,p_scoped boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  contract public.household_storage_contracts%ROWTYPE;
  owns_marker boolean:=false;
  actual_revision uuid;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id = p_household_id AND m.user_id = actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501'; END IF;
  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  IF p_expected_revision IS NULL THEN RAISE EXCEPTION 'Expected rule revision required' USING ERRCODE = '22023'; END IF;
  SELECT * INTO contract FROM public.household_storage_contracts WHERE household_id=p_household_id FOR SHARE;
  IF FOUND AND contract.writes_paused THEN RAISE EXCEPTION 'Storage writes paused' USING ERRCODE='PT423'; END IF;
  PERFORM 1 FROM public.households h WHERE h.id = p_household_id FOR NO KEY UPDATE;
  IF p_scoped IS DISTINCT FROM true AND EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes WHERE household_id=p_household_id) THEN
    RAISE EXCEPTION 'Scoped consumption rule required' USING ERRCODE='42501';
  END IF;
  IF contract.version=2 AND NOT public._storage_v2_write_authorized(p_household_id) THEN
    INSERT INTO public.household_storage_v2_transactions VALUES(p_household_id,pg_current_xact_id());
    owns_marker:=true;
  END IF;
  PERFORM 1 FROM public.household_items i WHERE i.household_id = p_household_id AND i.id = p_stock_id AND i.kind = 'stock' FOR UPDATE;
  SELECT r.revision INTO actual_revision FROM public.inventory_consumption_rules r
    WHERE r.household_id = p_household_id AND r.stock_id = p_stock_id FOR UPDATE;
  IF NOT FOUND THEN IF owns_marker THEN
    SET CONSTRAINTS ALL IMMEDIATE;
    DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  END IF; RETURN true; END IF;
  IF actual_revision IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'Consumption rule changed; reload before deleting' USING ERRCODE = '22023';
  END IF;
  PERFORM public._process_inventory_consumption(p_household_id,p_stock_id,
    (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date);
  DELETE FROM public.inventory_consumption_rules r
    WHERE r.household_id = p_household_id AND r.stock_id = p_stock_id;
  IF owns_marker THEN
    SET CONSTRAINTS ALL IMMEDIATE;
    DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.delete_consumption_rule_internal(uuid,text,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.delete_inventory_consumption_rule(p_household_id uuid,p_stock_id text,p_expected_revision uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  RETURN squiroo_mutation.delete_consumption_rule_internal(p_household_id,p_stock_id,p_expected_revision,false);
END;
$$;
CREATE FUNCTION squiroo_mutation.delete_consumption_rule_scoped(p_household_id uuid,p_membership_id uuid,p_stock_id text,p_expected_revision uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL);
  RETURN squiroo_mutation.delete_consumption_rule_internal(p_household_id,p_stock_id,p_expected_revision,true);
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.delete_consumption_rule_scoped(uuid,uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION squiroo_mutation.delete_consumption_rule_scoped(uuid,uuid,text,uuid) TO authenticated;
CREATE OR REPLACE FUNCTION public.membership_delete_inventory_consumption_rule(p_household_id uuid,p_membership_id uuid,p_stock_id text,p_expected_revision uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  RETURN squiroo_mutation.delete_consumption_rule_scoped(p_household_id,p_membership_id,p_stock_id,p_expected_revision);
END;
$$;
DO $post$
DECLARE target regprocedure; definer boolean; auth_exec boolean; expected_hash text; config text[];
BEGIN
  FOR target,definer,auth_exec,expected_hash,config IN VALUES
    ('squiroo_mutation.lock_scope(uuid,uuid,uuid)'::regprocedure,true,true,'857efc0e158c4af334ed527e2d1e92e4e44ba87ed1783473a0647b6f00677dad',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public._process_inventory_consumption(uuid,text,date)'::regprocedure,true,false,'3c6f0759e67a823dc47cc35f5d00700020d6d766b21f40f278ab3c057921c0d6',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public._process_inventory_consumption_and_restock(uuid,text,date)'::regprocedure,true,false,'98dcb281bbe7a7fee3a95f9e3b813f803bc813bc3e55fb9899fd3d14cd5ce2c1',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public.run_daily_inventory_consumption()'::regprocedure,true,false,'c09f69320e87f27ecef8b9730dcbb4700a8d44d5b2e135b10c81be18d4da18b4',ARRAY['search_path=pg_catalog, pg_temp','lock_timeout=2s']::text[]),
    ('public._finish_product_consumption_change(uuid,text,jsonb)'::regprocedure,false,false,'46f8a99af4d918d975b18800658df4243af140ab843833f5e8b914dac788f6d9',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('squiroo_mutation.save_consumption_rule_internal(uuid,text,uuid,jsonb,boolean)'::regprocedure,false,false,'9273a39cfb5ce3df3728d643832c1f41e3cff8de2b21bea79cf693d82de63b35',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public.save_inventory_consumption_rule(uuid,text,uuid,jsonb)'::regprocedure,true,true,'f63a9947da8132c2aff369e329b24502386bd96a79389af1f03262f40c30710a',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('squiroo_mutation.save_consumption_rule_checked_internal(uuid,text,text,uuid,jsonb,boolean)'::regprocedure,false,false,'9831f3fc8127a8df96a61101cf092862db367598cf4cbfecf1f8ec96ec1a13b3',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public.save_inventory_consumption_rule_checked(uuid,text,text,uuid,jsonb)'::regprocedure,true,true,'6c96d4a5567513483cf74b54f1d1347b919d9d34769c9e7c8da8b8978e4d4ade',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('squiroo_mutation.save_consumption_rule_checked_scoped(uuid,uuid,text,text,uuid,jsonb)'::regprocedure,true,true,'7372fb517abbe8d14fba1900380a947595f1da5c022f82f63f7dd4890f1d261e',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public.membership_save_inventory_consumption_rule_checked(uuid,uuid,text,text,uuid,jsonb)'::regprocedure,false,true,'95d7c5b8b294a28b8e69186f03bcc8ca8dbffdf23312b18504bb63f4da9726c5',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('squiroo_mutation.delete_consumption_rule_internal(uuid,text,uuid,boolean)'::regprocedure,false,false,'8556f308f6f3cef54b870da68c6741beece70d5051be15b7a789778ae9085005',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public.delete_inventory_consumption_rule(uuid,text,uuid)'::regprocedure,true,true,'269b0ccf0a18d6ac36f7e98cc6b7fb0213ba98df61751d8bc5cc29a0c751c85c',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('squiroo_mutation.delete_consumption_rule_scoped(uuid,uuid,text,uuid)'::regprocedure,true,true,'7bd281b8de14492ba10a1d92131923bcd5ea62d2ba68083620d8f9c0a16a5c67',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public.membership_delete_inventory_consumption_rule(uuid,uuid,text,uuid)'::regprocedure,false,true,'88d8a6982b191dcde02c0d9b68a77598ac9cd3da8af6f1da191515d8f7e793d8',ARRAY['search_path=pg_catalog, pg_temp']::text[])
  LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=target AND prosecdef=definer
      AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)
      AND proconfig=config AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=expected_hash)
      OR has_function_privilege('authenticated',target,'EXECUTE') IS DISTINCT FROM auth_exec
      OR has_function_privilege('anon',target,'EXECUTE') OR has_function_privilege('service_role',target,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected consumption rule source or grants: %',target;
    END IF;
  END LOOP;
END $post$;
COMMIT;
