-- Extend the existing inactive scoped cooking/plan write boundary to six cooking/plan RPCs.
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
  IF NOT validated OR existing IS DISTINCT FROM $old$CHECK ((workflow = ANY (ARRAY['create_normalized_manual_stock'::text, 'create_existing_normalized_stock'::text, 'edit_normalized_stock'::text, 'delete_normalized_stock'::text, 'adjust_normalized_closed_stock'::text, 'move_normalized_pantry_stock'::text, 'move_normalized_stock_to_freezer'::text, 'assign_normalized_recipe_stock'::text, 'mutate_normalized_recipe'::text, 'mutate_normalized_catalog_offer'::text, 'register_normalized_purchase'::text, 'confirm_normalized_recipe_purchase'::text, 'correct_normalized_purchase_packages'::text, 'void_normalized_expense'::text, 'create_normalized_freezer_batch'::text, 'adjust_normalized_freezer_portion'::text, 'transfer_normalized_freezer_portions'::text, 'edit_normalized_freezer_ingredient'::text, 'clear_normalized_freezer_batch'::text, 'mutate_normalized_freezer_layout'::text])))$old$ THEN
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
  'register_normalized_purchase','confirm_normalized_recipe_purchase','correct_normalized_purchase_packages','void_normalized_expense','create_normalized_freezer_batch','adjust_normalized_freezer_portion','transfer_normalized_freezer_portions','edit_normalized_freezer_ingredient','clear_normalized_freezer_batch','mutate_normalized_freezer_layout','set_normalized_cooking_slot','set_normalized_dated_meal_plan','complete_normalized_dated_meal_plan','clear_normalized_meal_plan_history','complete_normalized_cooking','recook_normalized_meal'));

-- Fixed migration-time changes to the exact four already-session-gated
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
    ('public.set_normalized_cooking_slot(uuid,uuid,jsonb)'::regprocedure,
      '3a95e78fc57d760fcc9e3400c78cc4dff547ad9501961437c0c7885d898959e5', 'df7178505eb0ee4f3f925144f3fea94b72d47b7c7477ae9dde1d6d401c9f3196'),
    ('public.set_normalized_dated_meal_plan(uuid,uuid,jsonb)'::regprocedure,
      '81a418ac852cd00009efb11069da6143bf0bf61d2c581ed835cf3356e2d8ac37', '5df02b05d7f7c20122a3315f14550b768013ce2bc7fdb554206d75085f08e4ef'),
    ('public.complete_normalized_dated_meal_plan(uuid,uuid,jsonb)'::regprocedure,
      'e93009bd93719cce96c06bc61a4100d6ddba445eec4a183d6acb2f9c5af554f0', '5ba02362f0c9641b48b193fb840fc8301a383f4ad30040aed092060f9f956dbd'),
    ('public.clear_normalized_meal_plan_history(uuid,uuid,jsonb)'::regprocedure,
      'f19371ff92dd759d0170360202debd9afbc53b00e19e5803b246eeac375f6d55', '199342dccc526d0c93ff936be7e2514592b5c453d53963a8afbb2f42c2dddc76')
  LOOP
    SELECT prosrc,proacl,proowner,proconfig,prosecdef INTO STRICT previous_source,previous_acl,previous_owner,previous_config,is_definer
      FROM pg_proc WHERE oid=target;
    IF NOT is_definer OR encode(sha256(convert_to(previous_source,'UTF8')),'hex') IS DISTINCT FROM before_hash
      OR NOT has_function_privilege('authenticated',target,'EXECUTE') OR has_function_privilege('anon',target,'EXECUTE')
      OR has_function_privilege('service_role',target,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected plan source or ACL: %',target;
    END IF;
    definition:=pg_get_functiondef(target);
    IF length(definition)-length(replace(definition,needle,''))<>length(needle) OR strpos(definition,needle)=0 THEN
      RAISE EXCEPTION 'Unexpected plan lock anchor: %',target;
    END IF;
    EXECUTE replace(definition,needle,needle||guard);
    SELECT prosrc,proacl,proowner,proconfig,prosecdef INTO STRICT current_source,current_acl,current_owner,current_config,is_definer
      FROM pg_proc WHERE oid=target;
    IF NOT is_definer OR current_acl IS DISTINCT FROM previous_acl OR current_owner IS DISTINCT FROM previous_owner
      OR current_config IS DISTINCT FROM previous_config
      OR encode(sha256(convert_to(current_source,'UTF8')),'hex') IS DISTINCT FROM after_hash THEN
      RAISE EXCEPTION 'Plan source or privileges changed unexpectedly: %',target;
    END IF;
  END LOOP;
END $routes$;

-- Two normalized cooking wrappers are unchanged; both delegate to a fixed
-- private invoker helper. Fingerprint wrappers and helper and guard only the
-- exact common transaction boundary before the underlying workflow's receipt.
DO $cooking$
DECLARE
  target constant regprocedure := 'public._run_normalized_cooking(uuid,uuid,text,jsonb)'::regprocedure;
  wrapper regprocedure; wrapper_hash text; definition text;
  previous_source text; current_source text; previous_owner oid; current_owner oid;
  previous_acl aclitem[]; current_acl aclitem[]; previous_config text[]; current_config text[];
  is_definer boolean;
  needle constant text := $anchor$  PERFORM 1 FROM public.households WHERE id=hid FOR NO KEY UPDATE;
$anchor$;
  guard constant text := $guard$  PERFORM squiroo_mutation.require_stock_scope(hid,op,CASE action_name
    WHEN 'complete_cooking' THEN 'complete_normalized_cooking'
    WHEN 'recook_meal' THEN 'recook_normalized_meal'
    ELSE NULL END);
$guard$;
BEGIN
  SELECT prosrc,proowner,proacl,proconfig,prosecdef INTO STRICT previous_source,previous_owner,previous_acl,previous_config,is_definer
    FROM pg_proc WHERE oid=target;
  IF is_definer OR previous_config IS DISTINCT FROM ARRAY['search_path=pg_catalog, pg_temp']::text[]
    OR encode(sha256(convert_to(previous_source,'UTF8')),'hex') IS DISTINCT FROM '4bcde2360200c63d8e62a8aa2c367204055de94653d5b3095cbd1f858f5a91f1'
    OR has_function_privilege('authenticated',target,'EXECUTE')
    OR has_function_privilege('anon',target,'EXECUTE')
    OR has_function_privilege('service_role',target,'EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected private cooking helper source or privileges';
  END IF;
  FOR wrapper,wrapper_hash IN VALUES
    ('public.complete_normalized_cooking(uuid,uuid,jsonb)'::regprocedure,'44d3e086854f73eec20423a4a27ca1ca99ef5cbd9c3cdce342e80bda36149cc9'),
    ('public.recook_normalized_meal(uuid,uuid,jsonb)'::regprocedure,'099180ea2d357ae3fbe6efd48052bbd70c4c6b5dc53019a1e1de43e17a48bb27')
  LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=wrapper AND prosecdef AND proowner=previous_owner
          AND proconfig=previous_config AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=wrapper_hash)
      OR NOT has_function_privilege('authenticated',wrapper,'EXECUTE')
      OR has_function_privilege('anon',wrapper,'EXECUTE')
      OR has_function_privilege('service_role',wrapper,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected cooking wrapper source or privileges: %',wrapper;
    END IF;
  END LOOP;
  definition:=pg_get_functiondef(target);
  IF length(definition)-length(replace(definition,needle,''))<>length(needle) THEN
    RAISE EXCEPTION 'Unexpected cooking helper lock anchor';
  END IF;
  EXECUTE replace(definition,needle,needle||guard);
  SELECT prosrc,proowner,proacl,proconfig,prosecdef INTO STRICT current_source,current_owner,current_acl,current_config,is_definer
    FROM pg_proc WHERE oid=target;
  IF is_definer OR previous_owner IS DISTINCT FROM current_owner OR previous_acl IS DISTINCT FROM current_acl
    OR previous_config IS DISTINCT FROM current_config
    OR encode(sha256(convert_to(current_source,'UTF8')),'hex') IS DISTINCT FROM '89c48058d5d7801330b54c1ac3aa9f2b5b66efdf00cf572eb5b470a6d7ccaf38' THEN
    RAISE EXCEPTION 'Cooking helper source or privileges changed unexpectedly';
  END IF;
END $cooking$;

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
  allowed_anchor constant text := $allowed$'mutate_normalized_freezer_layout')$allowed$;
  allowed_expansion constant text := $allowed$'mutate_normalized_freezer_layout',
    'set_normalized_cooking_slot',
    'set_normalized_dated_meal_plan',
    'complete_normalized_dated_meal_plan',
    'clear_normalized_meal_plan_history',
    'complete_normalized_cooking',
    'recook_normalized_meal')$allowed$;
  dispatch_anchor constant text := $dispatch$    ELSE RAISE EXCEPTION 'Invalid stock workflow'$dispatch$;
  dispatch_expansion constant text := $dispatch$    WHEN 'set_normalized_cooking_slot' THEN receipt:=public.set_normalized_cooking_slot(hid,op,payload);
    WHEN 'set_normalized_dated_meal_plan' THEN receipt:=public.set_normalized_dated_meal_plan(hid,op,payload);
    WHEN 'complete_normalized_dated_meal_plan' THEN receipt:=public.complete_normalized_dated_meal_plan(hid,op,payload);
    WHEN 'clear_normalized_meal_plan_history' THEN receipt:=public.clear_normalized_meal_plan_history(hid,op,payload);
    WHEN 'complete_normalized_cooking' THEN receipt:=public.complete_normalized_cooking(hid,op,payload);
    WHEN 'recook_normalized_meal' THEN receipt:=public.recook_normalized_meal(hid,op,payload);
    ELSE RAISE EXCEPTION 'Invalid stock workflow'$dispatch$;
  old_direct_0 constant text := $direct$    WHEN 'set_normalized_cooking_slot' THEN RETURN public.set_normalized_cooking_slot(p_household_id,p_operation_id,p_payload);
$direct$;
  old_direct_1 constant text := $direct$    WHEN 'set_normalized_dated_meal_plan' THEN RETURN public.set_normalized_dated_meal_plan(p_household_id,p_operation_id,p_payload);
$direct$;
  old_direct_2 constant text := $direct$    WHEN 'complete_normalized_dated_meal_plan' THEN RETURN public.complete_normalized_dated_meal_plan(p_household_id,p_operation_id,p_payload);
$direct$;
  old_direct_3 constant text := $direct$    WHEN 'clear_normalized_meal_plan_history' THEN RETURN public.clear_normalized_meal_plan_history(p_household_id,p_operation_id,p_payload);
$direct$;
  old_direct_4 constant text := $direct$    WHEN 'complete_normalized_cooking' THEN RETURN public.complete_normalized_cooking(p_household_id,p_operation_id,p_payload);
$direct$;
  old_direct_5 constant text := $direct$    WHEN 'recook_normalized_meal' THEN RETURN public.recook_normalized_meal(p_household_id,p_operation_id,p_payload);
$direct$;
BEGIN
  FOR target,before_hash,after_hash,should_define IN VALUES
    ('squiroo_mutation.run_stock_scope(uuid,uuid,uuid,text,jsonb)'::regprocedure,
      'c180722e890b39d2158f6d41e4c9f8bc13921560dde039480aa7a253ecec64bf', 'f7e3c186c84cb154e7254f13b2e3491b427239813c7feff560a90172215480a5',true),
    ('public.run_membership_inventory_workflow(uuid,uuid,uuid,text,jsonb)'::regprocedure,
      'd8c10f89764d4fcb8545732a2489a017884b81f9fbdbd367bb5c84853999c006', 'b6f0565de1f7ae44e5276aad837196a1d14fd69d7992f94662f68f597f45e472',false)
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
      IF length(next_source)-length(replace(next_source,old_direct_4,''))<>length(old_direct_4) THEN
        RAISE EXCEPTION 'Unexpected direct facade dispatch';
      END IF;
      next_source:=replace(next_source,old_direct_4,'');
      IF length(next_source)-length(replace(next_source,old_direct_5,''))<>length(old_direct_5) THEN
        RAISE EXCEPTION 'Unexpected direct facade dispatch';
      END IF;
      next_source:=replace(next_source,old_direct_5,'');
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
