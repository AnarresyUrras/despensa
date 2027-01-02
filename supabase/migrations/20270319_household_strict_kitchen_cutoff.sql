-- Extend the existing inactive scoped location/kitchen write boundary to four location/kitchen RPCs.
-- No additional marker/table/API, no household is activated, no receipt is adopted.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Do not expand an already active cutoff. Lock before checking either registry,
-- including concurrent scope writers; failure rolls back the complete migration.
LOCK TABLE squiroo_mutation.strict_stock_homes,squiroo_mutation.stock_scopes IN ACCESS EXCLUSIVE MODE;
DO $constraint$
DECLARE existing text; validated boolean;
BEGIN
  IF EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes)
    OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes) THEN
    RAISE EXCEPTION 'Strict-stock expansion requires dormant scope registries';
  END IF;
  SELECT pg_get_constraintdef(oid),convalidated INTO STRICT existing,validated
  FROM pg_constraint WHERE conrelid='squiroo_mutation.stock_scopes'::regclass
    AND conname='stock_scopes_workflow_check' AND contype='c';
  IF NOT validated OR existing IS DISTINCT FROM $old$CHECK ((workflow = ANY (ARRAY['create_normalized_manual_stock'::text, 'create_existing_normalized_stock'::text, 'edit_normalized_stock'::text, 'delete_normalized_stock'::text, 'adjust_normalized_closed_stock'::text, 'move_normalized_pantry_stock'::text, 'move_normalized_stock_to_freezer'::text, 'assign_normalized_recipe_stock'::text, 'mutate_normalized_recipe'::text, 'mutate_normalized_catalog_offer'::text, 'register_normalized_purchase'::text, 'confirm_normalized_recipe_purchase'::text, 'correct_normalized_purchase_packages'::text, 'void_normalized_expense'::text, 'create_normalized_freezer_batch'::text, 'adjust_normalized_freezer_portion'::text, 'transfer_normalized_freezer_portions'::text, 'edit_normalized_freezer_ingredient'::text, 'clear_normalized_freezer_batch'::text, 'mutate_normalized_freezer_layout'::text, 'set_normalized_cooking_slot'::text, 'set_normalized_dated_meal_plan'::text, 'complete_normalized_dated_meal_plan'::text, 'clear_normalized_meal_plan_history'::text, 'complete_normalized_cooking'::text, 'recook_normalized_meal'::text, 'add_normalized_recipe_shortages'::text, 'add_promotion_to_shopping'::text, 'set_normalized_shopping_recommendations'::text, 'set_normalized_shopping_suggestion_visibility'::text, 'mutate_normalized_restock_shopping_item'::text, 'add_normalized_restock_shopping_item'::text])))$old$ THEN
    RAISE EXCEPTION 'Unexpected strict-stock constraint';
  END IF;
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex')
      FROM pg_proc WHERE oid='squiroo_mutation.require_stock_scope(uuid,uuid,text)'::regprocedure)
      IS DISTINCT FROM '24df0d02f270c42ade72b2fcfe1148cc7a6bcf8cb5137a92b2247842bdd03550'
    OR (SELECT prosecdef FROM pg_proc WHERE oid='squiroo_mutation.require_stock_scope(uuid,uuid,text)'::regprocedure)
    OR (SELECT proconfig FROM pg_proc WHERE oid='squiroo_mutation.require_stock_scope(uuid,uuid,text)'::regprocedure)
      IS DISTINCT FROM ARRAY['search_path=pg_catalog, pg_temp']::text[]
    OR has_function_privilege('authenticated','squiroo_mutation.require_stock_scope(uuid,uuid,text)','EXECUTE')
    OR has_function_privilege('anon','squiroo_mutation.require_stock_scope(uuid,uuid,text)','EXECUTE')
    OR has_function_privilege('service_role','squiroo_mutation.require_stock_scope(uuid,uuid,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected stock guard source or privileges';
  END IF;
END $constraint$;
ALTER TABLE squiroo_mutation.stock_scopes DROP CONSTRAINT stock_scopes_workflow_check;
ALTER TABLE squiroo_mutation.stock_scopes ADD CONSTRAINT stock_scopes_workflow_check CHECK (workflow IN (
  'create_normalized_manual_stock','create_existing_normalized_stock','edit_normalized_stock',
  'delete_normalized_stock','adjust_normalized_closed_stock',
  'move_normalized_pantry_stock','move_normalized_stock_to_freezer',
  'assign_normalized_recipe_stock','mutate_normalized_recipe','mutate_normalized_catalog_offer',
  'register_normalized_purchase','confirm_normalized_recipe_purchase','correct_normalized_purchase_packages','void_normalized_expense','create_normalized_freezer_batch','adjust_normalized_freezer_portion','transfer_normalized_freezer_portions','edit_normalized_freezer_ingredient','clear_normalized_freezer_batch','mutate_normalized_freezer_layout','set_normalized_cooking_slot','set_normalized_dated_meal_plan','complete_normalized_dated_meal_plan','clear_normalized_meal_plan_history','complete_normalized_cooking','recook_normalized_meal','add_normalized_recipe_shortages','add_promotion_to_shopping','set_normalized_shopping_recommendations','set_normalized_shopping_suggestion_visibility','mutate_normalized_restock_shopping_item','add_normalized_restock_shopping_item','manage_normalized_pantry_location','rename_normalized_pantry_location','save_normalized_kitchen_layout','save_normalized_kitchen_layout_with_locations'));

-- Fixed migration-time changes to the exact one already-session-gated
-- definers. Guard immediately after the common locks, before any receipt or data.
DO $routes$
DECLARE
  target regprocedure; before_hash text; after_hash text; definition text;
  previous_acl aclitem[]; current_acl aclitem[];
  previous_owner oid; current_owner oid; previous_config text[]; current_config text[];
  previous_source text; current_source text; is_definer boolean;
  needle constant text := $anchor$  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
$anchor$;
  guard constant text := $guard$  PERFORM squiroo_mutation.require_stock_scope(p_household_id,p_operation_id,action_name);
$guard$;
BEGIN
  FOR target,before_hash,after_hash IN VALUES
    ('public.manage_normalized_pantry_location(uuid,uuid,jsonb)'::regprocedure,
      'bce828005faa8d8722319e6558ab7d2efe70e7736488069a0b38014c341c5545', '2a842063841efe7d1a4d008527745a717d9359ba539a4311b06bf7b265f5a55a')
  LOOP
    SELECT prosrc,proacl,proowner,proconfig,prosecdef INTO STRICT previous_source,previous_acl,previous_owner,previous_config,is_definer
      FROM pg_proc WHERE oid=target;
    IF NOT is_definer OR encode(sha256(convert_to(previous_source,'UTF8')),'hex') IS DISTINCT FROM before_hash
      OR NOT has_function_privilege('authenticated',target,'EXECUTE') OR has_function_privilege('anon',target,'EXECUTE')
      OR has_function_privilege('service_role',target,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected location source or ACL: %',target;
    END IF;
    definition:=pg_get_functiondef(target);
    IF length(definition)-length(replace(definition,needle,''))<>length(needle) OR strpos(definition,needle)=0 THEN
      RAISE EXCEPTION 'Unexpected location lock anchor: %',target;
    END IF;
    EXECUTE replace(definition,needle,needle||guard);
    SELECT prosrc,proacl,proowner,proconfig,prosecdef INTO STRICT current_source,current_acl,current_owner,current_config,is_definer
      FROM pg_proc WHERE oid=target;
    IF NOT is_definer OR current_acl IS DISTINCT FROM previous_acl OR current_owner IS DISTINCT FROM previous_owner
      OR current_config IS DISTINCT FROM previous_config
      OR encode(sha256(convert_to(current_source,'UTF8')),'hex') IS DISTINCT FROM after_hash THEN
      RAISE EXCEPTION 'Location source or privileges changed unexpectedly: %',target;
    END IF;
  END LOOP;
END $routes$;

-- Shared private rename helper: V2 is scoped and V1 keeps its exact existing
-- contract validation. Both public wrappers retain their original definitions.
DO $rename$
DECLARE
  target constant regprocedure := 'public._rename_pantry_location(uuid,uuid,jsonb,integer)'::regprocedure;
  wrapper regprocedure; wrapper_hash text; definition text;
  previous_source text; current_source text; previous_owner oid; current_owner oid;
  previous_acl aclitem[]; current_acl aclitem[]; previous_config text[]; current_config text[];
  is_definer boolean;
  needle constant text := $anchor$  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
$anchor$;
  guard constant text := $guard$  IF p_version=2 THEN
    PERFORM squiroo_mutation.require_stock_scope(p_household_id,p_operation_id,action_name);
  END IF;
$guard$;
BEGIN
  SELECT prosrc,proowner,proacl,proconfig,prosecdef INTO STRICT previous_source,previous_owner,previous_acl,previous_config,is_definer
    FROM pg_proc WHERE oid=target;
  IF is_definer OR previous_config IS DISTINCT FROM ARRAY['search_path=pg_catalog, pg_temp']::text[]
    OR encode(sha256(convert_to(previous_source,'UTF8')),'hex') IS DISTINCT FROM '213f75b76db1486e3d83735ba661faaa8868d35839e7e66d73d5d7c68ed04400'
    OR has_function_privilege('authenticated',target,'EXECUTE')
    OR has_function_privilege('anon',target,'EXECUTE')
    OR has_function_privilege('service_role',target,'EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected private rename helper source or privileges';
  END IF;
  FOR wrapper,wrapper_hash IN VALUES
    ('public.rename_normalized_pantry_location(uuid,uuid,jsonb)'::regprocedure,'c84b305a399b2f246d81a98dadf37d0c8439cda862efbab6eef82d41fc91afb3'),
    ('public.rename_pantry_location(uuid,uuid,jsonb)'::regprocedure,'ebd500b4245f2998cd804c59a1b4793e940fae6c09fd726a01202cc4417b2e00')
  LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=wrapper AND prosecdef AND proconfig=previous_config AND proowner=previous_owner
          AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=wrapper_hash)
      OR NOT has_function_privilege('authenticated',wrapper,'EXECUTE')
      OR has_function_privilege('anon',wrapper,'EXECUTE')
      OR has_function_privilege('service_role',wrapper,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected rename wrapper source or privileges: %',wrapper;
    END IF;
  END LOOP;
  definition:=pg_get_functiondef(target);
  IF length(definition)-length(replace(definition,needle,''))<>length(needle) THEN
    RAISE EXCEPTION 'Unexpected rename helper lock anchor';
  END IF;
  EXECUTE replace(definition,needle,needle||guard);
  SELECT prosrc,proowner,proacl,proconfig,prosecdef INTO STRICT current_source,current_owner,current_acl,current_config,is_definer
    FROM pg_proc WHERE oid=target;
  IF is_definer OR previous_owner IS DISTINCT FROM current_owner OR previous_acl IS DISTINCT FROM current_acl
    OR previous_config IS DISTINCT FROM current_config
    OR encode(sha256(convert_to(current_source,'UTF8')),'hex') IS DISTINCT FROM 'e90eeffadfdaa598b608659d32cbeff708db8b321044bd8c8ab1c34ebd721fd2' THEN
    RAISE EXCEPTION 'Rename helper source or privileges changed unexpectedly';
  END IF;
END $rename$;

-- Do not loosen a scope to cover a random child operation. The original
-- public kitchen routine delegates to a fixed private invoker with no parent.
-- Only the reviewed parent definer may pass its in-progress operation ID.
-- Keep the parent's exact typed authorization while retaining the original
-- independently generated child receipt ID and validation/transaction code.
DO $kitchen$
DECLARE
  inner_target constant regprocedure:='public.save_normalized_kitchen_layout(uuid,uuid,jsonb)'::regprocedure;
  parent_target constant regprocedure:='public.save_normalized_kitchen_layout_with_locations(uuid,uuid,jsonb)'::regprocedure;
  helper_target regprocedure; target regprocedure; expected_hash text; definition text;
  previous_source text; current_source text; next_source text; helper_source text;
  previous_owner oid; current_owner oid; previous_acl aclitem[]; current_acl aclitem[];
  previous_config text[]; current_config text[]; is_definer boolean;
  needle constant text := $anchor$  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household not found' USING ERRCODE='42501'; END IF;
$anchor$;
  child_guard constant text := $guard$  IF p_parent_operation_id IS NULL THEN
    PERFORM squiroo_mutation.require_stock_scope(p_household_id,p_operation_id,'save_normalized_kitchen_layout');
  ELSE
    PERFORM squiroo_mutation.require_stock_scope(p_household_id,p_parent_operation_id,'save_normalized_kitchen_layout_with_locations');
    IF p_operation_id IS NULL OR p_operation_id=p_parent_operation_id
      OR NOT EXISTS(SELECT 1 FROM public.inventory_operations WHERE household_id=p_household_id AND operation_id=p_parent_operation_id
        AND actor_id=actor AND request->>'action'='save_normalized_kitchen_layout_with_locations' AND result IS NULL)
      OR EXISTS(SELECT 1 FROM public.inventory_operations WHERE household_id=p_household_id AND operation_id=p_operation_id) THEN
      RAISE EXCEPTION 'Kitchen nested operation unavailable' USING ERRCODE='42501';
    END IF;
  END IF;
$guard$;
  parent_guard constant text := $guard$  PERFORM squiroo_mutation.require_stock_scope(p_household_id,p_operation_id,action_name);
$guard$;
  old_call constant text := $call$  PERFORM public.save_normalized_kitchen_layout(p_household_id,gen_random_uuid(),
    jsonb_build_object('expected',p_payload->'expected','next',next_layout));
$call$;
  new_call constant text := $call$  PERFORM squiroo_mutation.save_kitchen_layout_inner(p_household_id,gen_random_uuid(),
    jsonb_build_object('expected',p_payload->'expected','next',next_layout),p_operation_id);
$call$;
  wrapper_source constant text := $wrapper$
BEGIN
  RETURN squiroo_mutation.save_kitchen_layout_inner(p_household_id,p_operation_id,p_payload,NULL);
END;
$wrapper$;
BEGIN
  IF to_regprocedure('squiroo_mutation.save_kitchen_layout_inner(uuid,uuid,jsonb,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'Kitchen private helper already exists';
  END IF;
  FOR target,expected_hash IN VALUES
    (inner_target,'001a20ae3a737489c353190f7268134e19fde0c1a37e88fb0366bf14d2d9c720'),(parent_target,'953c5c379b9f914bac3e89c8b85ba6d845e619dcb99d4395b4eb6ba449443271')
  LOOP
    SELECT prosrc,proowner,proacl,proconfig,prosecdef INTO STRICT previous_source,previous_owner,previous_acl,previous_config,is_definer
      FROM pg_proc WHERE oid=target;
    IF NOT is_definer OR previous_owner IS DISTINCT FROM (SELECT oid FROM pg_roles WHERE rolname=current_user)
      OR previous_config IS DISTINCT FROM ARRAY['search_path=pg_catalog, pg_temp']::text[]
      OR encode(sha256(convert_to(previous_source,'UTF8')),'hex') IS DISTINCT FROM expected_hash
      OR NOT has_function_privilege('authenticated',target,'EXECUTE')
      OR has_function_privilege('anon',target,'EXECUTE') OR has_function_privilege('service_role',target,'EXECUTE')
      OR length(previous_source)-length(replace(previous_source,needle,''))<>length(needle) THEN
      RAISE EXCEPTION 'Unexpected original kitchen source or privileges: %',target;
    END IF;
    IF target=inner_target THEN
      helper_source:=replace(previous_source,needle,needle||child_guard);
      IF encode(sha256(convert_to(helper_source,'UTF8')),'hex') IS DISTINCT FROM '8e466aaac548607928a4c98e81b1fcfb4408315ae07aae2b14df4dcd8921bce5' THEN
        RAISE EXCEPTION 'Unexpected private kitchen helper replacement';
      END IF;
      EXECUTE format('CREATE FUNCTION squiroo_mutation.save_kitchen_layout_inner(p_household_id uuid,p_operation_id uuid,p_payload jsonb,p_parent_operation_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS %L',helper_source);
      REVOKE ALL ON FUNCTION squiroo_mutation.save_kitchen_layout_inner(uuid,uuid,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;
      helper_target:='squiroo_mutation.save_kitchen_layout_inner(uuid,uuid,jsonb,uuid)'::regprocedure;
      IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=helper_target AND NOT prosecdef AND proowner=previous_owner
        AND proconfig=previous_config AND prosrc=helper_source)
        OR has_function_privilege('authenticated',helper_target,'EXECUTE')
        OR has_function_privilege('anon',helper_target,'EXECUTE') OR has_function_privilege('service_role',helper_target,'EXECUTE') THEN
        RAISE EXCEPTION 'Unexpected private kitchen helper source or privileges';
      END IF;
      next_source:=wrapper_source;
      expected_hash:='26cc65845559c22934e50bda95121ec50ef20900e51f5e99ec689fa03de0a384';
    ELSE
      IF length(previous_source)-length(replace(previous_source,old_call,''))<>length(old_call) THEN
        RAISE EXCEPTION 'Unexpected kitchen nested call site';
      END IF;
      next_source:=replace(replace(previous_source,needle,needle||parent_guard),old_call,new_call);
      expected_hash:='334e299484dc6a565c3230d266dda31d711d64b16696bb3b9b2648bb3c56ce8e';
    END IF;
    IF encode(sha256(convert_to(next_source,'UTF8')),'hex') IS DISTINCT FROM expected_hash THEN
      RAISE EXCEPTION 'Unexpected kitchen wrapper or parent replacement';
    END IF;
    definition:=pg_get_functiondef(target);
    IF length(definition)-length(replace(definition,previous_source,''))<>length(previous_source) THEN
      RAISE EXCEPTION 'Unexpected kitchen source definition';
    END IF;
    EXECUTE replace(definition,previous_source,next_source);
    SELECT prosrc,proowner,proacl,proconfig,prosecdef INTO STRICT current_source,current_owner,current_acl,current_config,is_definer
      FROM pg_proc WHERE oid=target;
    IF NOT is_definer OR previous_owner IS DISTINCT FROM current_owner OR previous_acl IS DISTINCT FROM current_acl
      OR previous_config IS DISTINCT FROM current_config
      OR encode(sha256(convert_to(current_source,'UTF8')),'hex') IS DISTINCT FROM expected_hash THEN
      RAISE EXCEPTION 'Kitchen source or privileges changed unexpectedly: %',target;
    END IF;
  END LOOP;
END $kitchen$;

-- Expand the existing private fixed-case gateway and public INVOKER facade.
-- Only these literal reviewed routes can use the marker. It retains the existing
-- lock_scope checks, same-transaction marker, receipt binding and cleanup.
DO $gateway$
DECLARE
  target regprocedure; before_hash text; after_hash text; should_define boolean;
  previous_source text; current_source text; next_source text;
  previous_acl aclitem[]; current_acl aclitem[];
  previous_owner oid; current_owner oid; previous_config text[]; current_config text[];
  definition text; is_definer boolean;
  allowed_anchor constant text := $allowed$'add_normalized_restock_shopping_item')$allowed$;
  allowed_expansion constant text := $allowed$'add_normalized_restock_shopping_item',
    'manage_normalized_pantry_location',
    'rename_normalized_pantry_location',
    'save_normalized_kitchen_layout',
    'save_normalized_kitchen_layout_with_locations')$allowed$;
  dispatch_anchor constant text := $dispatch$    ELSE RAISE EXCEPTION 'Invalid stock workflow'$dispatch$;
  dispatch_expansion constant text := $dispatch$    WHEN 'manage_normalized_pantry_location' THEN receipt:=public.manage_normalized_pantry_location(hid,op,payload);
    WHEN 'rename_normalized_pantry_location' THEN receipt:=public.rename_normalized_pantry_location(hid,op,payload);
    WHEN 'save_normalized_kitchen_layout' THEN receipt:=public.save_normalized_kitchen_layout(hid,op,payload);
    WHEN 'save_normalized_kitchen_layout_with_locations' THEN receipt:=public.save_normalized_kitchen_layout_with_locations(hid,op,payload);
    ELSE RAISE EXCEPTION 'Invalid stock workflow'$dispatch$;
  empty_case constant text := $tail$  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,p_operation_id);
  CASE p_workflow
    ELSE RAISE EXCEPTION 'Unsupported membership workflow' USING ERRCODE='22023';
  END CASE;
$tail$;
  unsupported constant text := $tail$  RAISE EXCEPTION 'Unsupported membership workflow' USING ERRCODE='22023';
$tail$;
  old_direct_0 constant text := $direct$    WHEN 'manage_normalized_pantry_location' THEN RETURN public.manage_normalized_pantry_location(p_household_id,p_operation_id,p_payload);
$direct$;
  old_direct_1 constant text := $direct$    WHEN 'rename_normalized_pantry_location' THEN RETURN public.rename_normalized_pantry_location(p_household_id,p_operation_id,p_payload);
$direct$;
  old_direct_2 constant text := $direct$    WHEN 'save_normalized_kitchen_layout' THEN RETURN public.save_normalized_kitchen_layout(p_household_id,p_operation_id,p_payload);
$direct$;
  old_direct_3 constant text := $direct$    WHEN 'save_normalized_kitchen_layout_with_locations' THEN RETURN public.save_normalized_kitchen_layout_with_locations(p_household_id,p_operation_id,p_payload);
$direct$;
BEGIN
  FOR target,before_hash,after_hash,should_define IN VALUES
    ('squiroo_mutation.run_stock_scope(uuid,uuid,uuid,text,jsonb)'::regprocedure,
      '2ca3fe9b82d4ed0c98fef97f9bc255667d8f75f68fe8d550bf612e5e2b6997aa', '6ce5858db978b64e63c7e008e7042b9c0aecd9e1c029acb80723ca4c6ff80e37',true),
    ('public.run_membership_inventory_workflow(uuid,uuid,uuid,text,jsonb)'::regprocedure,
      'fde01512d700bbcb67959970050d82153ffe79ff5fdffd04108a7429bfd0b2cb', 'd99591b8d80641857cab401ebce61467406e0c46ba1b9c4e84103a92d2fd2999',false)
  LOOP
    SELECT prosrc,proacl,proowner,proconfig,prosecdef INTO STRICT previous_source,previous_acl,previous_owner,previous_config,is_definer
      FROM pg_proc WHERE oid=target;
    IF is_definer IS DISTINCT FROM should_define OR encode(sha256(convert_to(previous_source,'UTF8')),'hex') IS DISTINCT FROM before_hash
      OR NOT has_function_privilege('authenticated',target,'EXECUTE') OR has_function_privilege('anon',target,'EXECUTE')
      OR has_function_privilege('service_role',target,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected stock gateway source or ACL: %',target;
    END IF;
    IF length(previous_source)-length(replace(previous_source,allowed_anchor,''))<>length(allowed_anchor) THEN
      RAISE EXCEPTION 'Unexpected stock workflow list: %',target;
    END IF;
    next_source:=replace(previous_source,allowed_anchor,allowed_expansion);
    IF should_define THEN
      IF length(next_source)-length(replace(next_source,dispatch_anchor,''))<>length(dispatch_anchor) THEN
        RAISE EXCEPTION 'Unexpected stock dispatch anchor';
      END IF;
      next_source:=replace(next_source,dispatch_anchor,dispatch_expansion);
    ELSE
      IF length(next_source)-length(replace(next_source,old_direct_0,''))<>length(old_direct_0) THEN
        RAISE EXCEPTION 'Unexpected direct facade dispatch';
      END IF;
      next_source:=replace(next_source,old_direct_0,'');
      IF length(next_source)-length(replace(next_source,old_direct_1,''))<>length(old_direct_1) THEN
        RAISE EXCEPTION 'Unexpected direct facade dispatch';
      END IF;
      next_source:=replace(next_source,old_direct_1,'');
      IF length(next_source)-length(replace(next_source,old_direct_2,''))<>length(old_direct_2) THEN
        RAISE EXCEPTION 'Unexpected direct facade dispatch';
      END IF;
      next_source:=replace(next_source,old_direct_2,'');
      IF length(next_source)-length(replace(next_source,old_direct_3,''))<>length(old_direct_3) THEN
        RAISE EXCEPTION 'Unexpected direct facade dispatch';
      END IF;
      next_source:=replace(next_source,old_direct_3,'');
      IF length(next_source)-length(replace(next_source,empty_case,''))<>length(empty_case) THEN
        RAISE EXCEPTION 'Unexpected remaining unscoped facade';
      END IF;
      next_source:=replace(next_source,empty_case,unsupported);
    END IF;
    IF encode(sha256(convert_to(next_source,'UTF8')),'hex') IS DISTINCT FROM after_hash THEN
      RAISE EXCEPTION 'Unexpected stock gateway replacement: %',target;
    END IF;
    definition:=pg_get_functiondef(target);
    IF length(definition)-length(replace(definition,previous_source,''))<>length(previous_source) THEN
      RAISE EXCEPTION 'Unexpected stock gateway definition: %',target;
    END IF;
    EXECUTE replace(definition,previous_source,next_source);
    SELECT prosrc,proacl,proowner,proconfig,prosecdef INTO STRICT current_source,current_acl,current_owner,current_config,is_definer
      FROM pg_proc WHERE oid=target;
    IF is_definer IS DISTINCT FROM should_define OR current_acl IS DISTINCT FROM previous_acl OR current_owner IS DISTINCT FROM previous_owner
      OR current_config IS DISTINCT FROM previous_config
      OR encode(sha256(convert_to(current_source,'UTF8')),'hex') IS DISTINCT FROM after_hash THEN
      RAISE EXCEPTION 'Stock gateway source or privileges changed unexpectedly: %',target;
    END IF;
  END LOOP;
END $gateway$;
COMMIT;
