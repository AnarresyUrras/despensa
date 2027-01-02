-- Client-only reconciliation cutoff. No scheduled work or worker changes.
-- No activation; the existing strict registry must be dormant.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path=pg_catalog,pg_temp;
LOCK TABLE squiroo_mutation.strict_stock_homes,squiroo_mutation.stock_scopes IN ACCESS EXCLUSIVE MODE;
DO $dormant$
BEGIN
  IF EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes)
    OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes) THEN RAISE EXCEPTION 'Client reconciliation cutoff requires dormant scope registries'; END IF;
END $dormant$;
DO $pre$
DECLARE target regprocedure; definer boolean; auth_exec boolean; expected_hash text; config text[];
BEGIN
  FOR target,definer,auth_exec,expected_hash,config IN VALUES
    ('squiroo_mutation.lock_scope(uuid,uuid,uuid)'::regprocedure,true,true,'857efc0e158c4af334ed527e2d1e92e4e44ba87ed1783473a0647b6f00677dad',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public._process_inventory_consumption_and_restock(uuid,text,date)'::regprocedure,true,false,'98dcb281bbe7a7fee3a95f9e3b813f803bc813bc3e55fb9899fd3d14cd5ce2c1',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public.run_daily_inventory_consumption()'::regprocedure,true,false,'c09f69320e87f27ecef8b9730dcbb4700a8d44d5b2e135b10c81be18d4da18b4',ARRAY['search_path=pg_catalog, pg_temp','lock_timeout=2s']::text[]),
    ('public.reconcile_inventory_consumption(uuid)'::regprocedure,true,true,'fff06ea5874f487696515e30ffd52235b572c1b1880ae2fd4f30ec20dd6a6767',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public.reconcile_membership_inventory_consumption(uuid,uuid)'::regprocedure,false,true,'893ef78dbfe326390c450d5ca6949f86faf5f0c34e72447882aeb556ed71b135',ARRAY['search_path=pg_catalog, pg_temp']::text[])
  LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=target AND prosecdef=definer
      AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)
      AND proconfig=config
      AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=expected_hash)
      OR has_function_privilege('authenticated',target,'EXECUTE') IS DISTINCT FROM auth_exec
      OR has_function_privilege('anon',target,'EXECUTE') OR has_function_privilege('service_role',target,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected client reconciliation source or grants: %',target;
    END IF;
  END LOOP;
END $pre$;
CREATE FUNCTION squiroo_mutation.reconcile_consumption_internal(p_household_id uuid,p_scoped boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  target record;
  result_rows jsonb := '[]'::jsonb;
  as_of date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id=p_household_id AND m.user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  IF NOT squiroo_mutation.allow_membership_session(p_household_id) THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  -- Preserve the client/worker lock order for a future coordinated cutover.
  PERFORM 1 FROM public.household_storage_contracts WHERE household_id=p_household_id FOR SHARE;
  PERFORM 1 FROM public.households h WHERE h.id=p_household_id FOR NO KEY UPDATE;
  IF p_scoped IS DISTINCT FROM true AND EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes WHERE household_id=p_household_id) THEN
    RAISE EXCEPTION 'Scoped reconciliation required' USING ERRCODE='42501';
  END IF;
  FOR target IN SELECT r.stock_id FROM public.inventory_consumption_rules r WHERE r.household_id=p_household_id ORDER BY r.stock_id LOOP
    result_rows := result_rows || jsonb_build_array(public._process_inventory_consumption_and_restock(p_household_id,target.stock_id,as_of)
      || jsonb_build_object('stockId',target.stock_id));
  END LOOP;
  RETURN result_rows;
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.reconcile_consumption_internal(uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.reconcile_inventory_consumption(p_household_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  RETURN squiroo_mutation.reconcile_consumption_internal(p_household_id,false);
END;
$$;
CREATE FUNCTION squiroo_mutation.reconcile_consumption_scoped(p_household_id uuid,p_membership_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL);
  RETURN squiroo_mutation.reconcile_consumption_internal(p_household_id,true);
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.reconcile_consumption_scoped(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION squiroo_mutation.reconcile_consumption_scoped(uuid,uuid) TO authenticated;
CREATE OR REPLACE FUNCTION public.reconcile_membership_inventory_consumption(p_household_id uuid,p_membership_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  RETURN squiroo_mutation.reconcile_consumption_scoped(p_household_id,p_membership_id);
END;
$$;
DO $post$
DECLARE target regprocedure; definer boolean; auth_exec boolean; expected_hash text; config text[];
BEGIN
  FOR target,definer,auth_exec,expected_hash,config IN VALUES
    ('squiroo_mutation.lock_scope(uuid,uuid,uuid)'::regprocedure,true,true,'857efc0e158c4af334ed527e2d1e92e4e44ba87ed1783473a0647b6f00677dad',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public._process_inventory_consumption_and_restock(uuid,text,date)'::regprocedure,true,false,'98dcb281bbe7a7fee3a95f9e3b813f803bc813bc3e55fb9899fd3d14cd5ce2c1',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public.run_daily_inventory_consumption()'::regprocedure,true,false,'c09f69320e87f27ecef8b9730dcbb4700a8d44d5b2e135b10c81be18d4da18b4',ARRAY['search_path=pg_catalog, pg_temp','lock_timeout=2s']::text[]),
    ('public.reconcile_inventory_consumption(uuid)'::regprocedure,true,true,'32c6471638c80cb9b33d09da9a5a152399ebb758fd2356fbb2163f3b2c313d25',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public.reconcile_membership_inventory_consumption(uuid,uuid)'::regprocedure,false,true,'f2c059adbfcca3a415216bff17b3210d9125afcc9842b32163fedfd52a5694ed',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('squiroo_mutation.reconcile_consumption_internal(uuid,boolean)'::regprocedure,false,false,'bce0226cc0201ed394244430f060b8662deea09ce907f44cc0e3ce4cba1cd12e',ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('squiroo_mutation.reconcile_consumption_scoped(uuid,uuid)'::regprocedure,true,true,'fe36d5f1338e4952a2f5edd4d4624b5c7d64ec96bca63221a26a15d9d834a52a',ARRAY['search_path=pg_catalog, pg_temp']::text[])
  LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=target AND prosecdef=definer
      AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)
      AND proconfig=config
      AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=expected_hash)
      OR has_function_privilege('authenticated',target,'EXECUTE') IS DISTINCT FROM auth_exec
      OR has_function_privilege('anon',target,'EXECUTE') OR has_function_privilege('service_role',target,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected client reconciliation source or grants: %',target;
    END IF;
  END LOOP;
END $post$;
COMMIT;
