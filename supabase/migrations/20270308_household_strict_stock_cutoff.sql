-- Additive strict stock CRUD and closed-adjustment boundary. No household is marked strict by
-- installation; there is no public flag setter or marker-minting API.
-- Do not activate until all legacy routes, reads and channels are cut over.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE squiroo_mutation.strict_stock_homes (
  household_id uuid PRIMARY KEY REFERENCES public.households(id) ON DELETE CASCADE
);
CREATE TABLE squiroo_mutation.stock_scopes (
  household_id uuid PRIMARY KEY REFERENCES public.households(id) ON DELETE CASCADE,
  transaction_id xid8 NOT NULL,
  actor_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  operation_id uuid NOT NULL,
  workflow text NOT NULL CHECK (workflow IN (
    'create_normalized_manual_stock',
    'create_existing_normalized_stock',
    'edit_normalized_stock',
    'delete_normalized_stock',
    'adjust_normalized_closed_stock'))
);
ALTER TABLE squiroo_mutation.strict_stock_homes ENABLE ROW LEVEL SECURITY;
ALTER TABLE squiroo_mutation.stock_scopes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE squiroo_mutation.strict_stock_homes,
  squiroo_mutation.stock_scopes FROM PUBLIC,anon,authenticated,service_role;

-- Called solely inside the original definer after the three household
-- locks. The already-installed session floor remains in place. No receipt or business row is read before this check.
CREATE FUNCTION squiroo_mutation.require_stock_scope(hid uuid,op uuid,workflow_name text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NOT squiroo_mutation.allow_membership_session(hid) THEN
    RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501';
  END IF;
  IF EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes WHERE household_id=hid)
    AND NOT EXISTS(
      SELECT 1 FROM squiroo_mutation.stock_scopes s
      JOIN public.household_members m ON m.household_id=s.household_id
        AND m.user_id=s.actor_id AND m.membership_id=s.membership_id
      WHERE s.household_id=hid AND s.actor_id=auth.uid() AND s.operation_id=op
        AND s.workflow=workflow_name AND s.transaction_id=pg_current_xact_id_if_assigned()
    ) THEN
    RAISE EXCEPTION 'Scoped stock required' USING ERRCODE='42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.require_stock_scope(uuid,uuid,text)
  FROM PUBLIC,anon,authenticated,service_role;


-- Fixed migration-time transformation; exact original source, OID and
-- ACL are verified. No caller-supplied route selection or SQL.
DO $migration$
DECLARE
  target regprocedure;
  before_hash text;
  after_hash text;
  definition text;
  previous_acl aclitem[];
  current_acl aclitem[];
  previous_source text;
  current_source text;
  is_definer boolean;
  needle constant text := $anchor$  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
$anchor$;
  guard constant text := $guard$  PERFORM squiroo_mutation.require_stock_scope(p_household_id,p_operation_id,action_name);
$guard$;
BEGIN
 FOR target,before_hash,after_hash IN VALUES
-- create_normalized_manual_stock: 20270102_normalized_manual_stock.sql + 20270304 session gate
 ('public.create_normalized_manual_stock(uuid,uuid,jsonb)'::regprocedure,
  'c0d948c255a4864dc5f9178a65b495699fedd1cb254b7671180b34ec5a88fab8', 'ac7d9c2d629f188f8264c4b408e17585dc5fbefe9a2a3adc97b643c714a41d2c'),
-- create_existing_normalized_stock: 20270107_existing_normalized_stock.sql + 20270304 session gate
 ('public.create_existing_normalized_stock(uuid,uuid,jsonb)'::regprocedure,
  '00498267654ebb70d4403c04f699248f4a71c35f0e0291ed4ead5c8359e06863', '73e9ce63d25e34f75253b353bc3a56ea921386f6b04416e5cf19ef632d85e79a'),
-- edit_normalized_stock: 20270103_normalized_stock_edit.sql + 20270304 session gate
 ('public.edit_normalized_stock(uuid,uuid,jsonb)'::regprocedure,
  '03d431dc22f93b10ab91cd0c1ac4b169d71d3f389f39ac4882b2b18e19b86320', '4736e21effbca2a140ce002261239d8696ceb847d0d633c96dd51700346ddb53'),
-- delete_normalized_stock: 20270106_normalized_stock_deletion.sql + 20270304 session gate
 ('public.delete_normalized_stock(uuid,uuid,jsonb)'::regprocedure,
  '53e521c98815f76b95b512f1b139c5c46c1cfb13dbbbbfc1712c4e4109aa2be5', '03d854cc6ad069ee9d0e77a99a6699b35f9dfe9b9eb3cb2d7da9d66e300c810a'),
-- adjust_normalized_closed_stock: 20261224_storage_v2_closed_stock_adjustment.sql + 20270304 session gate
 ('public.adjust_normalized_closed_stock(uuid,uuid,jsonb)'::regprocedure,
  '46adfb8b9933c9cc5c4d1c7cd4a56283d72845d49a65c8f77ba2042769ac9468', 'ad1e1030cad93cceed5928f17e2239bd472545d7a18609cbd1bee1ca302197f1')
 LOOP
   SELECT p.prosrc,p.proacl,p.prosecdef INTO STRICT previous_source,previous_acl,is_definer
   FROM pg_proc p WHERE p.oid=target;
   IF NOT is_definer OR encode(sha256(convert_to(previous_source,'UTF8')),'hex') IS DISTINCT FROM before_hash THEN
     RAISE EXCEPTION 'Unexpected stock source: %',target;
   END IF;
   definition:=pg_get_functiondef(target);
   IF length(definition)-length(replace(definition,needle,''))<>length(needle)
     OR strpos(definition,needle)=0 THEN
     RAISE EXCEPTION 'Unexpected stock lock anchor: %',target;
   END IF;
   EXECUTE replace(definition,needle,needle||guard);
   SELECT p.prosrc,p.proacl,p.prosecdef INTO STRICT current_source,current_acl,is_definer
   FROM pg_proc p WHERE p.oid=target;
   IF NOT is_definer OR current_acl IS DISTINCT FROM previous_acl
     OR encode(sha256(convert_to(current_source,'UTF8')),'hex') IS DISTINCT FROM after_hash THEN
     RAISE EXCEPTION 'Stock scope changed unexpected source or permissions: %',target;
   END IF;
 END LOOP;
END $migration$;

-- Fixed, non-exposed definer: it can run only the reviewed five stock operations.
-- An authenticated SQL caller cannot mint an independent scope, select a
-- callable routine by name, or bypass the exact membership/receipt check.
CREATE FUNCTION squiroo_mutation.run_stock_scope(
  hid uuid,mid uuid,op uuid,workflow_name text,payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE receipt jsonb;
BEGIN
  IF op IS NULL OR workflow_name IS NULL OR workflow_name NOT IN (
    'create_normalized_manual_stock',
    'create_existing_normalized_stock',
    'edit_normalized_stock',
    'delete_normalized_stock',
    'adjust_normalized_closed_stock') OR jsonb_typeof(payload) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid stock workflow' USING ERRCODE='22023';
  END IF;
  PERFORM squiroo_mutation.lock_scope(hid,mid,op);
  INSERT INTO squiroo_mutation.stock_scopes
    VALUES(hid,pg_current_xact_id(),auth.uid(),mid,op,workflow_name);
  CASE workflow_name
    WHEN 'create_normalized_manual_stock' THEN receipt:=public.create_normalized_manual_stock(hid,op,payload);
    WHEN 'create_existing_normalized_stock' THEN receipt:=public.create_existing_normalized_stock(hid,op,payload);
    WHEN 'edit_normalized_stock' THEN receipt:=public.edit_normalized_stock(hid,op,payload);
    WHEN 'delete_normalized_stock' THEN receipt:=public.delete_normalized_stock(hid,op,payload);
    WHEN 'adjust_normalized_closed_stock' THEN receipt:=public.adjust_normalized_closed_stock(hid,op,payload);
    ELSE RAISE EXCEPTION 'Invalid stock workflow' USING ERRCODE='22023';
  END CASE;
  DELETE FROM squiroo_mutation.stock_scopes
    WHERE household_id=hid AND transaction_id=pg_current_xact_id()
      AND actor_id=auth.uid() AND membership_id=mid AND operation_id=op AND workflow=workflow_name;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing private stock scope' USING ERRCODE='42501'; END IF;
  RETURN receipt;
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.run_stock_scope(uuid,uuid,uuid,text,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION squiroo_mutation.run_stock_scope(uuid,uuid,uuid,text,jsonb) TO authenticated;


-- Preserve the exact facade INVOKER mode and grants; redirect only the
-- chosen five routes to the fixed typed scope. All other paths are unchanged.
DO $facade$
DECLARE
  target constant regprocedure := 'public.run_membership_inventory_workflow(uuid,uuid,uuid,text,jsonb)'::regprocedure;
  previous_source text;
  current_source text;
  previous_acl aclitem[];
  current_acl aclitem[];
  is_definer boolean;
BEGIN
  SELECT p.prosrc,p.proacl,p.prosecdef INTO STRICT previous_source,previous_acl,is_definer
  FROM pg_proc p WHERE p.oid=target;
  IF is_definer OR encode(sha256(convert_to(previous_source,'UTF8')),'hex') IS DISTINCT FROM '675d16303d787780f0c81c23dbdcf329774b1b85a1ab0a932605da3f2309dc8e' THEN
    RAISE EXCEPTION 'Unexpected inventory facade source';
  END IF;
  EXECUTE $definition$CREATE OR REPLACE FUNCTION public.run_membership_inventory_workflow(
  p_household_id uuid,p_membership_id uuid,p_operation_id uuid,p_workflow text,p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF p_operation_id IS NULL OR p_workflow IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid membership workflow' USING ERRCODE='22023';
  END IF;
  IF p_workflow IN (
    'add_normalized_manual_shopping_item',
    'edit_normalized_manual_shopping_item',
    'set_normalized_manual_shopping_checked',
    'delete_normalized_manual_shopping_item',
    'clear_normalized_completed_shopping_items') THEN
    RETURN squiroo_mutation.run_manual_shopping_scope(
      p_household_id,p_membership_id,p_operation_id,p_workflow,p_payload);
  END IF;
  IF p_workflow IN (
    'create_normalized_manual_stock',
    'create_existing_normalized_stock',
    'edit_normalized_stock',
    'delete_normalized_stock',
    'adjust_normalized_closed_stock') THEN
    RETURN squiroo_mutation.run_stock_scope(
      p_household_id,p_membership_id,p_operation_id,p_workflow,p_payload);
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
    WHEN 'rename_normalized_pantry_location' THEN RETURN public.rename_normalized_pantry_location(p_household_id,p_operation_id,p_payload);
    WHEN 'manage_normalized_pantry_location' THEN RETURN public.manage_normalized_pantry_location(p_household_id,p_operation_id,p_payload);
    WHEN 'register_normalized_purchase' THEN RETURN public.register_normalized_purchase(p_household_id,p_operation_id,p_payload);
    WHEN 'mutate_normalized_catalog_offer' THEN RETURN public.mutate_normalized_catalog_offer(p_household_id,p_operation_id,p_payload);
    WHEN 'correct_normalized_purchase_packages' THEN RETURN public.correct_normalized_purchase_packages(p_household_id,p_operation_id,p_payload);
    WHEN 'void_normalized_expense' THEN RETURN public.void_normalized_expense(p_household_id,p_operation_id,p_payload);
    WHEN 'adjust_normalized_freezer_portion' THEN RETURN public.adjust_normalized_freezer_portion(p_household_id,p_operation_id,p_payload);
    WHEN 'create_normalized_freezer_batch' THEN RETURN public.create_normalized_freezer_batch(p_household_id,p_operation_id,p_payload);
    WHEN 'clear_normalized_freezer_batch' THEN RETURN public.clear_normalized_freezer_batch(p_household_id,p_operation_id,p_payload);
    WHEN 'edit_normalized_freezer_ingredient' THEN RETURN public.edit_normalized_freezer_ingredient(p_household_id,p_operation_id,p_payload);
    WHEN 'save_normalized_kitchen_layout' THEN RETURN public.save_normalized_kitchen_layout(p_household_id,p_operation_id,p_payload);
    WHEN 'save_normalized_kitchen_layout_with_locations' THEN RETURN public.save_normalized_kitchen_layout_with_locations(p_household_id,p_operation_id,p_payload);
    WHEN 'mutate_normalized_freezer_layout' THEN RETURN public.mutate_normalized_freezer_layout(p_household_id,p_operation_id,p_payload);
    WHEN 'transfer_normalized_freezer_portions' THEN RETURN public.transfer_normalized_freezer_portions(p_household_id,p_operation_id,p_payload);
    WHEN 'add_normalized_recipe_shortages' THEN RETURN public.add_normalized_recipe_shortages(p_household_id,p_operation_id,p_payload);
    WHEN 'add_promotion_to_shopping' THEN RETURN public.add_promotion_to_shopping(p_household_id,p_operation_id,p_payload);
    WHEN 'set_normalized_shopping_recommendations' THEN RETURN public.set_normalized_shopping_recommendations(p_household_id,p_operation_id,p_payload);
    WHEN 'set_normalized_shopping_suggestion_visibility' THEN RETURN public.set_normalized_shopping_suggestion_visibility(p_household_id,p_operation_id,p_payload);
    WHEN 'add_normalized_restock_shopping_item' THEN RETURN public.add_normalized_restock_shopping_item(p_household_id,p_operation_id,p_payload);
    WHEN 'mutate_normalized_restock_shopping_item' THEN RETURN public.mutate_normalized_restock_shopping_item(p_household_id,p_operation_id,p_payload);
    WHEN 'confirm_normalized_recipe_purchase' THEN RETURN public.confirm_normalized_recipe_purchase(p_household_id,p_operation_id,p_payload);
    ELSE RAISE EXCEPTION 'Unsupported membership workflow' USING ERRCODE='22023';
  END CASE;
END;
$$;$definition$;
  SELECT p.prosrc,p.proacl,p.prosecdef INTO STRICT current_source,current_acl,is_definer
  FROM pg_proc p WHERE p.oid=target;
  IF is_definer OR current_acl IS DISTINCT FROM previous_acl
    OR encode(sha256(convert_to(current_source,'UTF8')),'hex') IS DISTINCT FROM 'f6d1573665105fbc5e599196fd50af79965360169ac24a3fef9a7eab75ea16db' THEN
    RAISE EXCEPTION 'Inventory facade changed unexpected source or privileges';
  END IF;
END $facade$;
COMMIT;
