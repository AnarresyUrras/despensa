-- Extend the existing inactive scoped catalog/recipe write boundary to three metadata RPCs.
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
  IF NOT validated OR existing IS DISTINCT FROM $old$CHECK ((workflow = ANY (ARRAY['create_normalized_manual_stock'::text, 'create_existing_normalized_stock'::text, 'edit_normalized_stock'::text, 'delete_normalized_stock'::text, 'adjust_normalized_closed_stock'::text, 'move_normalized_pantry_stock'::text, 'move_normalized_stock_to_freezer'::text])))$old$ THEN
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
  'assign_normalized_recipe_stock','mutate_normalized_recipe','mutate_normalized_catalog_offer'));

-- Fixed migration-time changes to the exact three already-session-gated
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
    ('public.assign_normalized_recipe_stock(uuid,uuid,jsonb)'::regprocedure,
      'd94a142def7643003a06a2345ab8836eaf1e8415ce1048767f79e760d651e85d', '1e9540f9961b3ec8285e598f3af1ccd4192496da2d303d67256a6fb74b2e6afe'),
    ('public.mutate_normalized_recipe(uuid,uuid,jsonb)'::regprocedure,
      'ecf9c5e3315d16b2a4fd98dbc84598ea5c937cb97605c8de7b6a9eb3e7b2f6e3', 'c6d94147cf2115a5eddb32728d4c0de756d5647c019fd4b242b387e01cc7089c'),
    ('public.mutate_normalized_catalog_offer(uuid,uuid,jsonb)'::regprocedure,
      '5153c3b55177a2159015f1e578ae89c0fd5eb7424b6f1dcdb4f449fa73eb9e94', '8d9737a96451580f6b0f7bbc1bf944fff2e101ce5bf9529376e51b00dc40452c')
  LOOP
    SELECT prosrc,proacl,proowner,proconfig,prosecdef INTO STRICT previous_source,previous_acl,previous_owner,previous_config,is_definer
      FROM pg_proc WHERE oid=target;
    -- #423 may already be installed in production before this dormant cutoff.
    IF target='public.mutate_normalized_catalog_offer(uuid,uuid,jsonb)'::regprocedure
      AND encode(sha256(convert_to(previous_source,'UTF8')),'hex')='440aad5ee0e188f72057e5bd3d0d1d8be0dd3bcbe13413c2d0feed9dd7a4ee03' THEN
      before_hash:='440aad5ee0e188f72057e5bd3d0d1d8be0dd3bcbe13413c2d0feed9dd7a4ee03';
      after_hash:='d2503fc3f4729c12f6fdf7820ba66c35c55ce15654c6dc188312083876d68a3d';
    END IF;
    IF NOT is_definer OR encode(sha256(convert_to(previous_source,'UTF8')),'hex') IS DISTINCT FROM before_hash
      OR NOT has_function_privilege('authenticated',target,'EXECUTE') OR has_function_privilege('anon',target,'EXECUTE')
      OR has_function_privilege('service_role',target,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected metadata source or ACL: %',target;
    END IF;
    definition:=pg_get_functiondef(target);
    IF length(definition)-length(replace(definition,needle,''))<>length(needle) OR strpos(definition,needle)=0 THEN
      RAISE EXCEPTION 'Unexpected metadata lock anchor: %',target;
    END IF;
    EXECUTE replace(definition,needle,needle||guard);
    SELECT prosrc,proacl,proowner,proconfig,prosecdef INTO STRICT current_source,current_acl,current_owner,current_config,is_definer
      FROM pg_proc WHERE oid=target;
    IF NOT is_definer OR current_acl IS DISTINCT FROM previous_acl OR current_owner IS DISTINCT FROM previous_owner
      OR current_config IS DISTINCT FROM previous_config
      OR encode(sha256(convert_to(current_source,'UTF8')),'hex') IS DISTINCT FROM after_hash THEN
      RAISE EXCEPTION 'Metadata source or privileges changed unexpectedly: %',target;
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
  allowed_anchor constant text := $allowed$'move_normalized_stock_to_freezer')$allowed$;
  allowed_expansion constant text := $allowed$'move_normalized_stock_to_freezer',
    'assign_normalized_recipe_stock',
    'mutate_normalized_recipe',
    'mutate_normalized_catalog_offer')$allowed$;
  dispatch_anchor constant text := $dispatch$    ELSE RAISE EXCEPTION 'Invalid stock workflow'$dispatch$;
  dispatch_expansion constant text := $dispatch$    WHEN 'assign_normalized_recipe_stock' THEN receipt:=public.assign_normalized_recipe_stock(hid,op,payload);
    WHEN 'mutate_normalized_recipe' THEN receipt:=public.mutate_normalized_recipe(hid,op,payload);
    WHEN 'mutate_normalized_catalog_offer' THEN receipt:=public.mutate_normalized_catalog_offer(hid,op,payload);
    ELSE RAISE EXCEPTION 'Invalid stock workflow'$dispatch$;
  old_direct_0 constant text := $direct$    WHEN 'assign_normalized_recipe_stock' THEN RETURN public.assign_normalized_recipe_stock(p_household_id,p_operation_id,p_payload);
$direct$;
  old_direct_1 constant text := $direct$    WHEN 'mutate_normalized_recipe' THEN RETURN public.mutate_normalized_recipe(p_household_id,p_operation_id,p_payload);
$direct$;
  old_direct_2 constant text := $direct$    WHEN 'mutate_normalized_catalog_offer' THEN RETURN public.mutate_normalized_catalog_offer(p_household_id,p_operation_id,p_payload);
$direct$;
BEGIN
  FOR target,before_hash,after_hash,should_define IN VALUES
    ('squiroo_mutation.run_stock_scope(uuid,uuid,uuid,text,jsonb)'::regprocedure,
      'a58171c82595349f44c560dec30773ae2e6c02cc4a931fc5abc5c07ddaa11e6c', '955067a4f0e141ffa87e7f71e75163d9359aa82c728e53d5a3a38cdc20d3728f',true),
    ('public.run_membership_inventory_workflow(uuid,uuid,uuid,text,jsonb)'::regprocedure,
      'a04656c2a95fd2269583053fea98e2c27c70d7550c3aedcf70795c3d52df2f73', 'c17a728334ec21f0753482d8ddecbf97047f19f4da57ef09981ed30cf4280291',false)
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
