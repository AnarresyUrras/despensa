-- Additive, isolated experiment: pin normalized writes and receipts to an
-- immutable membership instance. Existing endpoint grants are NOT cut over.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE SCHEMA squiroo_mutation;
REVOKE ALL ON SCHEMA squiroo_mutation FROM PUBLIC,anon,authenticated,service_role;
-- Only the non-exposed schema's narrow helper is callable by the invoker.
GRANT USAGE ON SCHEMA squiroo_mutation TO authenticated;

CREATE TABLE squiroo_mutation.operation_memberships (
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  operation_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  PRIMARY KEY(household_id,operation_id)
);
ALTER TABLE squiroo_mutation.operation_memberships ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE squiroo_mutation.operation_memberships FROM PUBLIC,anon,authenticated,service_role;

-- Lock the exact row before reading idempotency records or calling a workflow.
-- Follow the existing lock order: membership -> storage contract -> household.
-- Do not grant the caller UPDATE on membership or any private state.
CREATE FUNCTION squiroo_mutation.lock_scope(
  p_household_id uuid,p_membership_id uuid,p_operation_id uuid
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  bound_instance uuid;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL OR p_membership_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_members m
    WHERE m.household_id=p_household_id AND m.user_id=actor
      AND m.membership_id=p_membership_id FOR KEY SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=p_household_id AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;

  -- Reconciliation has no operation ID and never claims a receipt.
  IF p_operation_id IS NULL THEN RETURN; END IF;
  SELECT membership_id INTO bound_instance FROM squiroo_mutation.operation_memberships
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF bound_instance IS DISTINCT FROM p_membership_id THEN
      RAISE EXCEPTION 'Operation membership unavailable' USING ERRCODE='42501';
    END IF;
  ELSE
    -- Do not silently adopt a legacy receipt with unknown provenance.
    IF EXISTS(SELECT 1 FROM public.inventory_operations
      WHERE household_id=p_household_id AND operation_id=p_operation_id) THEN
      RAISE EXCEPTION 'Operation membership unavailable' USING ERRCODE='42501';
    END IF;
    INSERT INTO squiroo_mutation.operation_memberships(household_id,operation_id,membership_id)
      VALUES(p_household_id,p_operation_id,p_membership_id);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.lock_scope(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION squiroo_mutation.lock_scope(uuid,uuid,uuid) TO authenticated;

-- The public facade is INVOKER. Each explicitly allowed original RPC keeps
-- its own Auth checks, payload validation, privilege and idempotency rules.
-- No dynamic SQL or caller-supplied actor or function arguments.
CREATE FUNCTION public.run_membership_inventory_workflow(
  p_household_id uuid,p_membership_id uuid,p_operation_id uuid,p_workflow text,p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF p_operation_id IS NULL OR p_workflow IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid membership workflow' USING ERRCODE='22023';
  END IF;
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,p_operation_id);
  CASE p_workflow
    WHEN 'complete_normalized_cooking' THEN RETURN public.complete_normalized_cooking(p_household_id,p_operation_id,p_payload);
    WHEN 'recook_normalized_meal' THEN RETURN public.recook_normalized_meal(p_household_id,p_operation_id,p_payload);
    WHEN 'set_normalized_cooking_slot' THEN RETURN public.set_normalized_cooking_slot(p_household_id,p_operation_id,p_payload);
    WHEN 'set_normalized_dated_meal_plan' THEN RETURN public.set_normalized_dated_meal_plan(p_household_id,p_operation_id,p_payload);
    WHEN 'complete_normalized_dated_meal_plan' THEN RETURN public.complete_normalized_dated_meal_plan(p_household_id,p_operation_id,p_payload);
    WHEN 'clear_normalized_meal_plan_history' THEN RETURN public.clear_normalized_meal_plan_history(p_household_id,p_operation_id,p_payload);
    WHEN 'assign_normalized_recipe_stock' THEN RETURN public.assign_normalized_recipe_stock(p_household_id,p_operation_id,p_payload);
    WHEN 'mutate_normalized_recipe' THEN RETURN public.mutate_normalized_recipe(p_household_id,p_operation_id,p_payload);
    WHEN 'move_normalized_pantry_stock' THEN RETURN public.move_normalized_pantry_stock(p_household_id,p_operation_id,p_payload);
    WHEN 'move_normalized_stock_to_freezer' THEN RETURN public.move_normalized_stock_to_freezer(p_household_id,p_operation_id,p_payload);
    WHEN 'create_normalized_manual_stock' THEN RETURN public.create_normalized_manual_stock(p_household_id,p_operation_id,p_payload);
    WHEN 'create_existing_normalized_stock' THEN RETURN public.create_existing_normalized_stock(p_household_id,p_operation_id,p_payload);
    WHEN 'edit_normalized_stock' THEN RETURN public.edit_normalized_stock(p_household_id,p_operation_id,p_payload);
    WHEN 'delete_normalized_stock' THEN RETURN public.delete_normalized_stock(p_household_id,p_operation_id,p_payload);
    WHEN 'rename_normalized_pantry_location' THEN RETURN public.rename_normalized_pantry_location(p_household_id,p_operation_id,p_payload);
    WHEN 'manage_normalized_pantry_location' THEN RETURN public.manage_normalized_pantry_location(p_household_id,p_operation_id,p_payload);
    WHEN 'register_normalized_purchase' THEN RETURN public.register_normalized_purchase(p_household_id,p_operation_id,p_payload);
    WHEN 'mutate_normalized_catalog_offer' THEN RETURN public.mutate_normalized_catalog_offer(p_household_id,p_operation_id,p_payload);
    WHEN 'correct_normalized_purchase_packages' THEN RETURN public.correct_normalized_purchase_packages(p_household_id,p_operation_id,p_payload);
    WHEN 'void_normalized_expense' THEN RETURN public.void_normalized_expense(p_household_id,p_operation_id,p_payload);
    WHEN 'adjust_normalized_closed_stock' THEN RETURN public.adjust_normalized_closed_stock(p_household_id,p_operation_id,p_payload);
    WHEN 'adjust_normalized_freezer_portion' THEN RETURN public.adjust_normalized_freezer_portion(p_household_id,p_operation_id,p_payload);
    WHEN 'create_normalized_freezer_batch' THEN RETURN public.create_normalized_freezer_batch(p_household_id,p_operation_id,p_payload);
    WHEN 'clear_normalized_freezer_batch' THEN RETURN public.clear_normalized_freezer_batch(p_household_id,p_operation_id,p_payload);
    WHEN 'edit_normalized_freezer_ingredient' THEN RETURN public.edit_normalized_freezer_ingredient(p_household_id,p_operation_id,p_payload);
    WHEN 'save_normalized_kitchen_layout' THEN RETURN public.save_normalized_kitchen_layout(p_household_id,p_operation_id,p_payload);
    WHEN 'save_normalized_kitchen_layout_with_locations' THEN RETURN public.save_normalized_kitchen_layout_with_locations(p_household_id,p_operation_id,p_payload);
    WHEN 'mutate_normalized_freezer_layout' THEN RETURN public.mutate_normalized_freezer_layout(p_household_id,p_operation_id,p_payload);
    WHEN 'transfer_normalized_freezer_portions' THEN RETURN public.transfer_normalized_freezer_portions(p_household_id,p_operation_id,p_payload);
    WHEN 'add_normalized_recipe_shortages' THEN RETURN public.add_normalized_recipe_shortages(p_household_id,p_operation_id,p_payload);
    WHEN 'add_normalized_manual_shopping_item' THEN RETURN public.add_normalized_manual_shopping_item(p_household_id,p_operation_id,p_payload);
    WHEN 'add_promotion_to_shopping' THEN RETURN public.add_promotion_to_shopping(p_household_id,p_operation_id,p_payload);
    WHEN 'set_normalized_manual_shopping_checked' THEN RETURN public.set_normalized_manual_shopping_checked(p_household_id,p_operation_id,p_payload);
    WHEN 'edit_normalized_manual_shopping_item' THEN RETURN public.edit_normalized_manual_shopping_item(p_household_id,p_operation_id,p_payload);
    WHEN 'set_normalized_shopping_recommendations' THEN RETURN public.set_normalized_shopping_recommendations(p_household_id,p_operation_id,p_payload);
    WHEN 'delete_normalized_manual_shopping_item' THEN RETURN public.delete_normalized_manual_shopping_item(p_household_id,p_operation_id,p_payload);
    WHEN 'clear_normalized_completed_shopping_items' THEN RETURN public.clear_normalized_completed_shopping_items(p_household_id,p_operation_id,p_payload);
    WHEN 'set_normalized_shopping_suggestion_visibility' THEN RETURN public.set_normalized_shopping_suggestion_visibility(p_household_id,p_operation_id,p_payload);
    WHEN 'add_normalized_restock_shopping_item' THEN RETURN public.add_normalized_restock_shopping_item(p_household_id,p_operation_id,p_payload);
    WHEN 'mutate_normalized_restock_shopping_item' THEN RETURN public.mutate_normalized_restock_shopping_item(p_household_id,p_operation_id,p_payload);
    WHEN 'confirm_normalized_recipe_purchase' THEN RETURN public.confirm_normalized_recipe_purchase(p_household_id,p_operation_id,p_payload);
    ELSE RAISE EXCEPTION 'Unsupported membership workflow' USING ERRCODE='22023';
  END CASE;
END;
$$;
REVOKE ALL ON FUNCTION public.run_membership_inventory_workflow(uuid,uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.run_membership_inventory_workflow(uuid,uuid,uuid,text,jsonb) TO authenticated;

-- Automatic consumption catch-up is a separate transaction: revalidate the
-- same instance even when the previous workflow's retry is still pending.
CREATE FUNCTION public.reconcile_membership_inventory_consumption(
  p_household_id uuid,p_membership_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,NULL);
  RETURN public.reconcile_inventory_consumption(p_household_id);
END;
$$;
REVOKE ALL ON FUNCTION public.reconcile_membership_inventory_consumption(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_membership_inventory_consumption(uuid,uuid) TO authenticated;
COMMIT;
