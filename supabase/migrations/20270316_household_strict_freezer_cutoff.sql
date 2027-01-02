-- Extend the existing inactive scoped freezer write boundary to six freezer RPCs.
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
  IF NOT validated OR existing IS DISTINCT FROM $old$CHECK ((workflow = ANY (ARRAY['create_normalized_manual_stock'::text, 'create_existing_normalized_stock'::text, 'edit_normalized_stock'::text, 'delete_normalized_stock'::text, 'adjust_normalized_closed_stock'::text, 'move_normalized_pantry_stock'::text, 'move_normalized_stock_to_freezer'::text, 'assign_normalized_recipe_stock'::text, 'mutate_normalized_recipe'::text, 'mutate_normalized_catalog_offer'::text, 'register_normalized_purchase'::text, 'confirm_normalized_recipe_purchase'::text, 'correct_normalized_purchase_packages'::text, 'void_normalized_expense'::text])))$old$ THEN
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
  'register_normalized_purchase','confirm_normalized_recipe_purchase','correct_normalized_purchase_packages','void_normalized_expense','create_normalized_freezer_batch','adjust_normalized_freezer_portion','transfer_normalized_freezer_portions','edit_normalized_freezer_ingredient','clear_normalized_freezer_batch','mutate_normalized_freezer_layout'));

-- Fixed migration-time changes to the exact six already-session-gated
-- definers. Guard immediately after the common locks, before any receipt or data.
DO $routes$
DECLARE
  target regprocedure; before_hash text; after_hash text; definition text;
  previous_acl aclitem[]; current_acl aclitem[];
  previous_owner oid; current_owner oid; previous_config text[]; current_config text[];
  previous_source text; current_source text; is_definer boolean;
  route_needle text; route_guard text;
  needle constant text := $anchor$  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
$anchor$;
  guard constant text := $guard$  PERFORM squiroo_mutation.require_stock_scope(p_household_id,p_operation_id,action_name);
$guard$;
BEGIN
  FOR target,before_hash,after_hash IN VALUES
    ('public.create_normalized_freezer_batch(uuid,uuid,jsonb)'::regprocedure,
      '0cb4ee9f66af8973e604c2876a7cf3d3c48bbfc0e5d3308869ed185f40732776', '81f3dc24172eeab82e3f539e001ccfe7e1c4f92cc508c141948e2447d7ee4489'),
    ('public.adjust_normalized_freezer_portion(uuid,uuid,jsonb)'::regprocedure,
      '156373aac26358633e0af1f0de902d40c0d3c8f3852f616243fa1ce5bf871b0e', 'd94f0f181af05f3e2626b921461065f7f2f2b52f4c54fbdd0bcfac2e3073be1a'),
    ('public.transfer_normalized_freezer_portions(uuid,uuid,jsonb)'::regprocedure,
      'da7098387ce2f5a29f689a008d6232673a982d5355adbed30838f1178e080eac', 'cdfadf2e127582978c9fdac75c55431a939a08d2f0e6f5cdf297bcf36b0a6316'),
    ('public.edit_normalized_freezer_ingredient(uuid,uuid,jsonb)'::regprocedure,
      '26fe01b5426e43674df6d58389fdd4b10b7c0ed3dbf39c2ed3509e6fe76e7245', '2cb9cd9b13f325649dec53ba8aff75205578bd2dfc50fe51234d6e2c42c52a0b'),
    ('public.clear_normalized_freezer_batch(uuid,uuid,jsonb)'::regprocedure,
      '529199e0c6cc61aa0e2e6fafa5f360d34a3e96f4604496dbac6a40518903c74b', '9769a3aeab09fb50f26a964e193d0a0eaf17af7556abbffdc72d8d6269c1568f'),
    ('public.mutate_normalized_freezer_layout(uuid,uuid,jsonb)'::regprocedure,
      '98f4f5d6d4b3c546186d54da298cea4cf5152ea7fefef68e678a7010482be3cc', 'a2d3bef1f70af7c29bdba318a09fe1d11813b719664b8a50146b5d7ecc388234')
  LOOP
    SELECT prosrc,proacl,proowner,proconfig,prosecdef INTO STRICT previous_source,previous_acl,previous_owner,previous_config,is_definer
      FROM pg_proc WHERE oid=target;
    IF NOT is_definer OR encode(sha256(convert_to(previous_source,'UTF8')),'hex') IS DISTINCT FROM before_hash
      OR NOT has_function_privilege('authenticated',target,'EXECUTE') OR has_function_privilege('anon',target,'EXECUTE')
      OR has_function_privilege('service_role',target,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected freezer source or ACL: %',target;
    END IF;
    route_needle:=needle; route_guard:=guard;
    IF target='public.mutate_normalized_freezer_layout(uuid,uuid,jsonb)'::regprocedure THEN
      route_needle:=$anchor$  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household not found' USING ERRCODE='42501'; END IF;
$anchor$;
    END IF;
    definition:=pg_get_functiondef(target);
    IF length(definition)-length(replace(definition,route_needle,''))<>length(route_needle) OR strpos(definition,route_needle)=0 THEN
      RAISE EXCEPTION 'Unexpected freezer lock anchor: %',target;
    END IF;
    EXECUTE replace(definition,route_needle,route_needle||route_guard);
    SELECT prosrc,proacl,proowner,proconfig,prosecdef INTO STRICT current_source,current_acl,current_owner,current_config,is_definer
      FROM pg_proc WHERE oid=target;
    IF NOT is_definer OR current_acl IS DISTINCT FROM previous_acl OR current_owner IS DISTINCT FROM previous_owner
      OR current_config IS DISTINCT FROM previous_config
      OR encode(sha256(convert_to(current_source,'UTF8')),'hex') IS DISTINCT FROM after_hash THEN
      RAISE EXCEPTION 'Freezer source or privileges changed unexpectedly: %',target;
    END IF;
  END LOOP;
END $routes$;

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
  allowed_anchor constant text := $allowed$'void_normalized_expense')$allowed$;
  allowed_expansion constant text := $allowed$'void_normalized_expense',
    'create_normalized_freezer_batch',
    'adjust_normalized_freezer_portion',
    'transfer_normalized_freezer_portions',
    'edit_normalized_freezer_ingredient',
    'clear_normalized_freezer_batch',
    'mutate_normalized_freezer_layout')$allowed$;
  dispatch_anchor constant text := $dispatch$    ELSE RAISE EXCEPTION 'Invalid stock workflow'$dispatch$;
  dispatch_expansion constant text := $dispatch$    WHEN 'create_normalized_freezer_batch' THEN receipt:=public.create_normalized_freezer_batch(hid,op,payload);
    WHEN 'adjust_normalized_freezer_portion' THEN receipt:=public.adjust_normalized_freezer_portion(hid,op,payload);
    WHEN 'transfer_normalized_freezer_portions' THEN receipt:=public.transfer_normalized_freezer_portions(hid,op,payload);
    WHEN 'edit_normalized_freezer_ingredient' THEN receipt:=public.edit_normalized_freezer_ingredient(hid,op,payload);
    WHEN 'clear_normalized_freezer_batch' THEN receipt:=public.clear_normalized_freezer_batch(hid,op,payload);
    WHEN 'mutate_normalized_freezer_layout' THEN receipt:=public.mutate_normalized_freezer_layout(hid,op,payload);
    ELSE RAISE EXCEPTION 'Invalid stock workflow'$dispatch$;
  old_direct_0 constant text := $direct$    WHEN 'create_normalized_freezer_batch' THEN RETURN public.create_normalized_freezer_batch(p_household_id,p_operation_id,p_payload);
$direct$;
  old_direct_1 constant text := $direct$    WHEN 'adjust_normalized_freezer_portion' THEN RETURN public.adjust_normalized_freezer_portion(p_household_id,p_operation_id,p_payload);
$direct$;
  old_direct_2 constant text := $direct$    WHEN 'transfer_normalized_freezer_portions' THEN RETURN public.transfer_normalized_freezer_portions(p_household_id,p_operation_id,p_payload);
$direct$;
  old_direct_3 constant text := $direct$    WHEN 'edit_normalized_freezer_ingredient' THEN RETURN public.edit_normalized_freezer_ingredient(p_household_id,p_operation_id,p_payload);
$direct$;
  old_direct_4 constant text := $direct$    WHEN 'clear_normalized_freezer_batch' THEN RETURN public.clear_normalized_freezer_batch(p_household_id,p_operation_id,p_payload);
$direct$;
  old_direct_5 constant text := $direct$    WHEN 'mutate_normalized_freezer_layout' THEN RETURN public.mutate_normalized_freezer_layout(p_household_id,p_operation_id,p_payload);
$direct$;
BEGIN
  FOR target,before_hash,after_hash,should_define IN VALUES
    ('squiroo_mutation.run_stock_scope(uuid,uuid,uuid,text,jsonb)'::regprocedure,
      '4606fe8c10b2017242bd38217099f574e4f36d37abd113452bd21256a62dc719', 'c180722e890b39d2158f6d41e4c9f8bc13921560dde039480aa7a253ecec64bf',true),
    ('public.run_membership_inventory_workflow(uuid,uuid,uuid,text,jsonb)'::regprocedure,
      'dd1b41085e0b9762632a67acaab472cda154d204d1dbea1397c278d408a06749', 'd8c10f89764d4fcb8545732a2489a017884b81f9fbdbd367bb5c84853999c006',false)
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
