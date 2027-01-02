-- Extend the existing inactive strict-stock scope to the two placement RPCs.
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
  IF NOT validated OR existing IS DISTINCT FROM $old$CHECK ((workflow = ANY (ARRAY['create_normalized_manual_stock'::text, 'create_existing_normalized_stock'::text, 'edit_normalized_stock'::text, 'delete_normalized_stock'::text, 'adjust_normalized_closed_stock'::text])))$old$ THEN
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
  'move_normalized_pantry_stock','move_normalized_stock_to_freezer'));

-- Fixed migration-time changes to the exact two already-session-gated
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
    ('public.move_normalized_pantry_stock(uuid,uuid,jsonb)'::regprocedure,
      '4bd9c482213fb083e8ecfcb9d0b3b9b4b83a297530c41d713b93e0ca318165cb', 'eecd1e6c3bc0316ffb36ed5f7b9ca958734ee32bf958f07a717ccb6980b86b59'),
    ('public.move_normalized_stock_to_freezer(uuid,uuid,jsonb)'::regprocedure,
      '1ff2861015bf76ce5d09bea0432567493217434ea356a2b75cb8470c8032e18b', 'fbb7f9ff52a139240f44d418875783a8e00cd0321fdb8ac43225ff1ef73a3a54')
  LOOP
    SELECT prosrc,proacl,proowner,proconfig,prosecdef INTO STRICT previous_source,previous_acl,previous_owner,previous_config,is_definer
      FROM pg_proc WHERE oid=target;
    IF NOT is_definer OR encode(sha256(convert_to(previous_source,'UTF8')),'hex') IS DISTINCT FROM before_hash
      OR NOT has_function_privilege('authenticated',target,'EXECUTE') OR has_function_privilege('anon',target,'EXECUTE')
      OR has_function_privilege('service_role',target,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected placement source or ACL: %',target;
    END IF;
    definition:=pg_get_functiondef(target);
    IF length(definition)-length(replace(definition,needle,''))<>length(needle) OR strpos(definition,needle)=0 THEN
      RAISE EXCEPTION 'Unexpected placement lock anchor: %',target;
    END IF;
    EXECUTE replace(definition,needle,needle||guard);
    SELECT prosrc,proacl,proowner,proconfig,prosecdef INTO STRICT current_source,current_acl,current_owner,current_config,is_definer
      FROM pg_proc WHERE oid=target;
    IF NOT is_definer OR current_acl IS DISTINCT FROM previous_acl OR current_owner IS DISTINCT FROM previous_owner
      OR current_config IS DISTINCT FROM previous_config
      OR encode(sha256(convert_to(current_source,'UTF8')),'hex') IS DISTINCT FROM after_hash THEN
      RAISE EXCEPTION 'Placement source or privileges changed unexpectedly: %',target;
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
  allowed_anchor constant text := $allowed$'adjust_normalized_closed_stock')$allowed$;
  allowed_expansion constant text := $allowed$'adjust_normalized_closed_stock',
    'move_normalized_pantry_stock',
    'move_normalized_stock_to_freezer')$allowed$;
  dispatch_anchor constant text := $dispatch$    ELSE RAISE EXCEPTION 'Invalid stock workflow'$dispatch$;
  dispatch_expansion constant text := $dispatch$    WHEN 'move_normalized_pantry_stock' THEN receipt:=public.move_normalized_pantry_stock(hid,op,payload);
    WHEN 'move_normalized_stock_to_freezer' THEN receipt:=public.move_normalized_stock_to_freezer(hid,op,payload);
    ELSE RAISE EXCEPTION 'Invalid stock workflow'$dispatch$;
  old_direct constant text := $direct$    WHEN 'move_normalized_pantry_stock' THEN RETURN public.move_normalized_pantry_stock(p_household_id,p_operation_id,p_payload);
    WHEN 'move_normalized_stock_to_freezer' THEN RETURN public.move_normalized_stock_to_freezer(p_household_id,p_operation_id,p_payload);
$direct$;
BEGIN
  FOR target,before_hash,after_hash,should_define IN VALUES
    ('squiroo_mutation.run_stock_scope(uuid,uuid,uuid,text,jsonb)'::regprocedure,
      'aa85f958fe5bda98f33ff29da79614b2205159a93516018d056c7d2a748f0363', 'a58171c82595349f44c560dec30773ae2e6c02cc4a931fc5abc5c07ddaa11e6c',true),
    ('public.run_membership_inventory_workflow(uuid,uuid,uuid,text,jsonb)'::regprocedure,
      'f6d1573665105fbc5e599196fd50af79965360169ac24a3fef9a7eab75ea16db', 'a04656c2a95fd2269583053fea98e2c27c70d7550c3aedcf70795c3d52df2f73',false)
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
      IF length(next_source)-length(replace(next_source,old_direct,''))<>length(old_direct) THEN
        RAISE EXCEPTION 'Unexpected direct facade dispatch';
      END IF;
      next_source:=replace(next_source,old_direct,'');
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
