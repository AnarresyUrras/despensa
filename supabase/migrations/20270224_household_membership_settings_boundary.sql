-- Additive typed settings facades for the isolated v2 membership experiment.
-- Original RPCs remain present for existing clients; no production cutover.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Authentication, membership, v2 contract and household are pinned by the
-- existing narrow private helper. Original RPCs retain all validation,
-- revision checks, owner checks and their exact result types.
CREATE FUNCTION public.membership_save_inventory_consumption_rule_checked(p_household_id uuid,p_membership_id uuid,p_stock_id text,p_expected_unit text,p_expected_revision uuid,p_rule jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL);
  RETURN public.save_inventory_consumption_rule_checked(p_household_id,p_stock_id,p_expected_unit,p_expected_revision,p_rule);
END;
$$;
REVOKE ALL ON FUNCTION public.membership_save_inventory_consumption_rule_checked(uuid,uuid,text,text,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.membership_save_inventory_consumption_rule_checked(uuid,uuid,text,text,uuid,jsonb) TO authenticated;

CREATE FUNCTION public.membership_delete_inventory_consumption_rule(p_household_id uuid,p_membership_id uuid,p_stock_id text,p_expected_revision uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL);
  RETURN public.delete_inventory_consumption_rule(p_household_id,p_stock_id,p_expected_revision);
END;
$$;
REVOKE ALL ON FUNCTION public.membership_delete_inventory_consumption_rule(uuid,uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.membership_delete_inventory_consumption_rule(uuid,uuid,text,uuid) TO authenticated;

CREATE FUNCTION public.membership_get_restock_email_preference(p_household_id uuid,p_membership_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL);
  RETURN public.get_restock_email_preference(p_household_id);
END;
$$;
REVOKE ALL ON FUNCTION public.membership_get_restock_email_preference(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.membership_get_restock_email_preference(uuid,uuid) TO authenticated;

CREATE FUNCTION public.membership_set_restock_email_preference(p_household_id uuid,p_membership_id uuid,p_enabled boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL);
  RETURN public.set_restock_email_preference(p_household_id,p_enabled);
END;
$$;
REVOKE ALL ON FUNCTION public.membership_set_restock_email_preference(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.membership_set_restock_email_preference(uuid,uuid,boolean) TO authenticated;

CREATE FUNCTION public.membership_save_active_promotion(p_household_id uuid,p_membership_id uuid,p_id uuid,p_expected_revision integer,p_data jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL);
  RETURN public.save_active_promotion(p_household_id,p_id,p_expected_revision,p_data);
END;
$$;
REVOKE ALL ON FUNCTION public.membership_save_active_promotion(uuid,uuid,uuid,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.membership_save_active_promotion(uuid,uuid,uuid,integer,jsonb) TO authenticated;

CREATE FUNCTION public.membership_save_household_food_budget(p_household_id uuid,p_membership_id uuid,p_expected_revision integer,p_settings jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL);
  RETURN public.save_household_food_budget(p_household_id,p_expected_revision,p_settings);
END;
$$;
REVOKE ALL ON FUNCTION public.membership_save_household_food_budget(uuid,uuid,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.membership_save_household_food_budget(uuid,uuid,integer,jsonb) TO authenticated;

CREATE FUNCTION public.membership_get_household_invitation(p_household_id uuid,p_membership_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL);
  RETURN public.get_household_invitation(p_household_id);
END;
$$;
REVOKE ALL ON FUNCTION public.membership_get_household_invitation(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.membership_get_household_invitation(uuid,uuid) TO authenticated;

CREATE FUNCTION public.membership_change_household_invitation(p_household_id uuid,p_membership_id uuid,p_expected_revision uuid,p_enable boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL);
  RETURN public.change_household_invitation(p_household_id,p_expected_revision,p_enable);
END;
$$;
REVOKE ALL ON FUNCTION public.membership_change_household_invitation(uuid,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.membership_change_household_invitation(uuid,uuid,uuid,boolean) TO authenticated;

CREATE FUNCTION public.membership_get_household_membership(p_household_id uuid,p_membership_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL);
  RETURN public.get_household_membership(p_household_id);
END;
$$;
REVOKE ALL ON FUNCTION public.membership_get_household_membership(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.membership_get_household_membership(uuid,uuid) TO authenticated;

CREATE FUNCTION public.membership_transfer_household_ownership(p_household_id uuid,p_membership_id uuid,p_expected_revision uuid,p_target_membership_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL);
  RETURN public.transfer_household_ownership(p_household_id,p_expected_revision,p_target_membership_id);
END;
$$;
REVOKE ALL ON FUNCTION public.membership_transfer_household_ownership(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.membership_transfer_household_ownership(uuid,uuid,uuid,uuid) TO authenticated;

COMMIT;
