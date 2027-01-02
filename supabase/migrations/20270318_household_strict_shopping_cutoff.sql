-- Extend the existing inactive scoped shopping write boundary to six shopping RPCs.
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
  IF NOT validated OR existing IS DISTINCT FROM $old$CHECK ((workflow = ANY (ARRAY['create_normalized_manual_stock'::text, 'create_existing_normalized_stock'::text, 'edit_normalized_stock'::text, 'delete_normalized_stock'::text, 'adjust_normalized_closed_stock'::text, 'move_normalized_pantry_stock'::text, 'move_normalized_stock_to_freezer'::text, 'assign_normalized_recipe_stock'::text, 'mutate_normalized_recipe'::text, 'mutate_normalized_catalog_offer'::text, 'register_normalized_purchase'::text, 'confirm_normalized_recipe_purchase'::text, 'correct_normalized_purchase_packages'::text, 'void_normalized_expense'::text, 'create_normalized_freezer_batch'::text, 'adjust_normalized_freezer_portion'::text, 'transfer_normalized_freezer_portions'::text, 'edit_normalized_freezer_ingredient'::text, 'clear_normalized_freezer_batch'::text, 'mutate_normalized_freezer_layout'::text, 'set_normalized_cooking_slot'::text, 'set_normalized_dated_meal_plan'::text, 'complete_normalized_dated_meal_plan'::text, 'clear_normalized_meal_plan_history'::text, 'complete_normalized_cooking'::text, 'recook_normalized_meal'::text])))$old$ THEN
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
  'register_normalized_purchase','confirm_normalized_recipe_purchase','correct_normalized_purchase_packages','void_normalized_expense','create_normalized_freezer_batch','adjust_normalized_freezer_portion','transfer_normalized_freezer_portions','edit_normalized_freezer_ingredient','clear_normalized_freezer_batch','mutate_normalized_freezer_layout','set_normalized_cooking_slot','set_normalized_dated_meal_plan','complete_normalized_dated_meal_plan','clear_normalized_meal_plan_history','complete_normalized_cooking','recook_normalized_meal','add_normalized_recipe_shortages','add_promotion_to_shopping','set_normalized_shopping_recommendations','set_normalized_shopping_suggestion_visibility','mutate_normalized_restock_shopping_item','add_normalized_restock_shopping_item'));

-- Fixed migration-time changes to the exact five already-session-gated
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
    ('public.add_normalized_recipe_shortages(uuid,uuid,jsonb)'::regprocedure,
      'e158259d16c8b0e42aef5fb4a00ec2ba716609ab46b73bef8502adbf0ead7028', '43d62d9487e8e24db49ef999f8bc70baa6eaf3004f9f5b3f94dc96b6a5d97e1b'),
    ('public.add_promotion_to_shopping(uuid,uuid,jsonb)'::regprocedure,
      '211c1ed295053d1e1835bfe31cf0be10b4f8fecf098396d65179921151714eb6', '778d41818ced0662c96dd03024ca722c5aa4fac1c79872c1a4d83086772ac660'),
    ('public.set_normalized_shopping_recommendations(uuid,uuid,jsonb)'::regprocedure,
      'f700e944cf3b19835a6ca126723d30672d37ea0abf5336e1fa0fbcdd36125d3b', 'ecdf2cb398b274f7b0b3ce279c60d41433584f8e4ae6571fdf8614b895cb77c0'),
    ('public.set_normalized_shopping_suggestion_visibility(uuid,uuid,jsonb)'::regprocedure,
      '0c6f0e66af63ce2c526c1cdd63a4d24a25aa5996b0d75590ac0f496b0c34f732', 'e010f1f893b572d3940cb8592d328371e46374085826559f9f2fe4552573e172'),
    ('public.mutate_normalized_restock_shopping_item(uuid,uuid,jsonb)'::regprocedure,
      '2fcd794ec0bd223352f99c6c362fc27e79c24110ed9aed05df8fd91a05d0e4da', '9773635e80a3a040095782bbbbc949552a18c68ec52ad30eba22371ac2341d67')
  LOOP
    SELECT prosrc,proacl,proowner,proconfig,prosecdef INTO STRICT previous_source,previous_acl,previous_owner,previous_config,is_definer
      FROM pg_proc WHERE oid=target;
    IF NOT is_definer OR encode(sha256(convert_to(previous_source,'UTF8')),'hex') IS DISTINCT FROM before_hash
      OR NOT has_function_privilege('authenticated',target,'EXECUTE') OR has_function_privilege('anon',target,'EXECUTE')
      OR has_function_privilege('service_role',target,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected shopping source or ACL: %',target;
    END IF;
    definition:=pg_get_functiondef(target);
    IF length(definition)-length(replace(definition,needle,''))<>length(needle) OR strpos(definition,needle)=0 THEN
      RAISE EXCEPTION 'Unexpected shopping lock anchor: %',target;
    END IF;
    EXECUTE replace(definition,needle,needle||guard);
    SELECT prosrc,proacl,proowner,proconfig,prosecdef INTO STRICT current_source,current_acl,current_owner,current_config,is_definer
      FROM pg_proc WHERE oid=target;
    IF NOT is_definer OR current_acl IS DISTINCT FROM previous_acl OR current_owner IS DISTINCT FROM previous_owner
      OR current_config IS DISTINCT FROM previous_config
      OR encode(sha256(convert_to(current_source,'UTF8')),'hex') IS DISTINCT FROM after_hash THEN
      RAISE EXCEPTION 'Shopping source or privileges changed unexpectedly: %',target;
    END IF;
  END LOOP;
END $routes$;

-- The legacy restock alias intentionally supports V2 and can create its own
-- transaction marker. Guard BOTH modes for V2, but retain V1 compatibility.
-- Only the normalized action is in the typed scope registry, so a marked V2
-- home cannot call the legacy action to bypass scope or adopt old receipts.
DO $restock$
DECLARE
  target constant regprocedure := 'public._add_restock_shopping_item(uuid,uuid,jsonb,boolean)'::regprocedure;
  wrapper regprocedure; wrapper_hash text; definition text;
  previous_source text; current_source text; previous_owner oid; current_owner oid;
  previous_acl aclitem[]; current_acl aclitem[]; previous_config text[]; current_config text[];
  is_definer boolean;
  needle constant text := $anchor$  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
$anchor$;
  guard constant text := $guard$  IF contract.version=2 THEN
    PERFORM squiroo_mutation.require_stock_scope(p_household_id,p_operation_id,action_name);
  END IF;
$guard$;
BEGIN
  SELECT prosrc,proowner,proacl,proconfig,prosecdef INTO STRICT previous_source,previous_owner,previous_acl,previous_config,is_definer
    FROM pg_proc WHERE oid=target;
  IF NOT is_definer OR previous_config IS DISTINCT FROM ARRAY['search_path=pg_catalog, pg_temp']::text[]
    OR encode(sha256(convert_to(previous_source,'UTF8')),'hex') IS DISTINCT FROM 'c34f4b4c3f7c0bcabea212d23c07f5d6d6d25614443840c79e943b1633f8a767'
    OR has_function_privilege('authenticated',target,'EXECUTE')
    OR has_function_privilege('anon',target,'EXECUTE')
    OR has_function_privilege('service_role',target,'EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected private restock helper source or privileges';
  END IF;
  FOR wrapper,wrapper_hash IN VALUES
    ('public.add_normalized_restock_shopping_item(uuid,uuid,jsonb)'::regprocedure,'9e449057f99168a080573d812df2eab029af29c25c0bae2b63927cc73683fa90'),
    ('public.add_restock_shopping_item(uuid,uuid,jsonb)'::regprocedure,'b5e1856abeee5f51b04861a3afc472f977fa659d4661e05bb4856606b1f5c2ec')
  LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=wrapper AND prosecdef AND proconfig=previous_config AND proowner=previous_owner
          AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=wrapper_hash)
      OR NOT has_function_privilege('authenticated',wrapper,'EXECUTE')
      OR has_function_privilege('anon',wrapper,'EXECUTE')
      OR has_function_privilege('service_role',wrapper,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected restock wrapper source or privileges: %',wrapper;
    END IF;
  END LOOP;
  definition:=pg_get_functiondef(target);
  IF length(definition)-length(replace(definition,needle,''))<>length(needle) THEN
    RAISE EXCEPTION 'Unexpected restock helper lock anchor';
  END IF;
  EXECUTE replace(definition,needle,needle||guard);
  SELECT prosrc,proowner,proacl,proconfig,prosecdef INTO STRICT current_source,current_owner,current_acl,current_config,is_definer
    FROM pg_proc WHERE oid=target;
  IF NOT is_definer OR previous_owner IS DISTINCT FROM current_owner OR previous_acl IS DISTINCT FROM current_acl
    OR previous_config IS DISTINCT FROM current_config
    OR encode(sha256(convert_to(current_source,'UTF8')),'hex') IS DISTINCT FROM '5c5e3b90d0cd751f1ced6aa5537d5dad395dff18b33c45a15f5332b4d226a66d' THEN
    RAISE EXCEPTION 'Restock helper source or privileges changed unexpectedly';
  END IF;
END $restock$;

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
  allowed_anchor constant text := $allowed$'recook_normalized_meal')$allowed$;
  allowed_expansion constant text := $allowed$'recook_normalized_meal',
    'add_normalized_recipe_shortages',
    'add_promotion_to_shopping',
    'set_normalized_shopping_recommendations',
    'set_normalized_shopping_suggestion_visibility',
    'mutate_normalized_restock_shopping_item',
    'add_normalized_restock_shopping_item')$allowed$;
  dispatch_anchor constant text := $dispatch$    ELSE RAISE EXCEPTION 'Invalid stock workflow'$dispatch$;
  dispatch_expansion constant text := $dispatch$    WHEN 'add_normalized_recipe_shortages' THEN receipt:=public.add_normalized_recipe_shortages(hid,op,payload);
    WHEN 'add_promotion_to_shopping' THEN receipt:=public.add_promotion_to_shopping(hid,op,payload);
    WHEN 'set_normalized_shopping_recommendations' THEN receipt:=public.set_normalized_shopping_recommendations(hid,op,payload);
    WHEN 'set_normalized_shopping_suggestion_visibility' THEN receipt:=public.set_normalized_shopping_suggestion_visibility(hid,op,payload);
    WHEN 'mutate_normalized_restock_shopping_item' THEN receipt:=public.mutate_normalized_restock_shopping_item(hid,op,payload);
    WHEN 'add_normalized_restock_shopping_item' THEN receipt:=public.add_normalized_restock_shopping_item(hid,op,payload);
    ELSE RAISE EXCEPTION 'Invalid stock workflow'$dispatch$;
  old_direct_0 constant text := $direct$    WHEN 'add_normalized_recipe_shortages' THEN RETURN public.add_normalized_recipe_shortages(p_household_id,p_operation_id,p_payload);
$direct$;
  old_direct_1 constant text := $direct$    WHEN 'add_promotion_to_shopping' THEN RETURN public.add_promotion_to_shopping(p_household_id,p_operation_id,p_payload);
$direct$;
  old_direct_2 constant text := $direct$    WHEN 'set_normalized_shopping_recommendations' THEN RETURN public.set_normalized_shopping_recommendations(p_household_id,p_operation_id,p_payload);
$direct$;
  old_direct_3 constant text := $direct$    WHEN 'set_normalized_shopping_suggestion_visibility' THEN RETURN public.set_normalized_shopping_suggestion_visibility(p_household_id,p_operation_id,p_payload);
$direct$;
  old_direct_4 constant text := $direct$    WHEN 'mutate_normalized_restock_shopping_item' THEN RETURN public.mutate_normalized_restock_shopping_item(p_household_id,p_operation_id,p_payload);
$direct$;
  old_direct_5 constant text := $direct$    WHEN 'add_normalized_restock_shopping_item' THEN RETURN public.add_normalized_restock_shopping_item(p_household_id,p_operation_id,p_payload);
$direct$;
BEGIN
  FOR target,before_hash,after_hash,should_define IN VALUES
    ('squiroo_mutation.run_stock_scope(uuid,uuid,uuid,text,jsonb)'::regprocedure,
      'f7e3c186c84cb154e7254f13b2e3491b427239813c7feff560a90172215480a5', '2ca3fe9b82d4ed0c98fef97f9bc255667d8f75f68fe8d550bf612e5e2b6997aa',true),
    ('public.run_membership_inventory_workflow(uuid,uuid,uuid,text,jsonb)'::regprocedure,
      'b6f0565de1f7ae44e5276aad837196a1d14fd69d7992f94662f68f597f45e472', 'fde01512d700bbcb67959970050d82153ffe79ff5fdffd04108a7429bfd0b2cb',false)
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
