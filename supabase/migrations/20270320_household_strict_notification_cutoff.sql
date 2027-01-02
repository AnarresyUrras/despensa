-- Strict personal notification write cutoff; no household is activated.
-- Original SELECT/RLS and unmarked writes remain available. Direct table
-- writes in a marked home are denied independently of the browser workflow.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path=pg_catalog,pg_temp;
LOCK TABLE squiroo_mutation.strict_stock_homes,squiroo_mutation.stock_scopes,public.notification_preferences,public.notification_personal_state IN ACCESS EXCLUSIVE MODE;

DO $check$
DECLARE target regclass; policy_name text; expected_hash text; role_name text; gate regprocedure; gate_hash text;
BEGIN
  IF EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes)
    OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes) THEN
    RAISE EXCEPTION 'Notification cutoff requires dormant scope registries';
  END IF;
  -- The private typed writers will execute as the trusted table owner, so
  -- verify the exact membership/session gate on which their row scope relies.
  FOR gate,gate_hash IN VALUES
    ('squiroo_mutation.lock_scope(uuid,uuid,uuid)'::regprocedure,'857efc0e158c4af334ed527e2d1e92e4e44ba87ed1783473a0647b6f00677dad'),
    ('public.is_household_member(uuid)'::regprocedure,'6a8c540bc927e2b0819412e3e0f0c0024ce5624c177cdf4c73d4c1bc2aa56303')
  LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=gate AND prosecdef
      AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)
      AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']::text[]
      AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=gate_hash)
      OR NOT has_function_privilege('authenticated',gate,'EXECUTE')
      OR has_function_privilege('anon',gate,'EXECUTE') OR has_function_privilege('service_role',gate,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected notification membership gate source or permissions: %',gate;
    END IF;
  END LOOP;
  FOR target,policy_name,expected_hash IN VALUES
    ('public.notification_preferences'::regclass,'personal_notification_preferences','e069de8296804b81e4823fe62650ee16ce53b4951e370e3fd398bb79e2b75589'),
    ('public.notification_personal_state'::regclass,'personal_notification_state','3c2b35f553c5af9da6e5d00e3fa0bb46ddf69ee7fb7378a30229bbd7d53440bb')
  LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=target AND relrowsecurity AND NOT relforcerowsecurity
      AND relowner=(SELECT oid FROM pg_roles WHERE rolname=current_user))
      OR (SELECT count(*) FROM pg_policy WHERE polrelid=target)<>1
      OR NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid=target AND polname=policy_name
        AND polcmd='*' AND polpermissive AND polroles=ARRAY[(SELECT oid FROM pg_roles WHERE rolname='authenticated')]
        AND encode(sha256(convert_to(pg_get_expr(polqual,polrelid),'UTF8')),'hex')=expected_hash
        AND encode(sha256(convert_to(pg_get_expr(polwithcheck,polrelid),'UTF8')),'hex')=expected_hash)
      OR NOT has_table_privilege('authenticated',target,'SELECT')
      OR NOT has_table_privilege('authenticated',target,'INSERT')
      OR NOT has_table_privilege('authenticated',target,'UPDATE')
      OR NOT has_table_privilege('authenticated',target,'DELETE')
      OR has_table_privilege('authenticated',target,'TRUNCATE,REFERENCES,TRIGGER') THEN
      RAISE EXCEPTION 'Unexpected notification table ownership, RLS or ACL: %',target;
    END IF;
    FOREACH role_name IN ARRAY ARRAY['anon','service_role'] LOOP
      IF has_table_privilege(role_name,target,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION 'Unexpected notification table access: % %',role_name,target;
      END IF;
    END LOOP;
  END LOOP;
END $check$;

-- This predicate reveals no marker for an unrelated household. Existing
-- user_id/member policies compose with it; no SELECT policy is changed.
CREATE FUNCTION squiroo_mutation.unscoped_notification_write_ok(hid uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT public.is_household_member(hid)
    AND NOT EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes s WHERE s.household_id=hid);
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.unscoped_notification_write_ok(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION squiroo_mutation.unscoped_notification_write_ok(uuid) TO authenticated;

CREATE POLICY strict_notification_insert ON public.notification_preferences AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (squiroo_mutation.unscoped_notification_write_ok(household_id));
CREATE POLICY strict_notification_update ON public.notification_preferences AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (squiroo_mutation.unscoped_notification_write_ok(household_id))
  WITH CHECK (squiroo_mutation.unscoped_notification_write_ok(household_id));
CREATE POLICY strict_notification_delete ON public.notification_preferences AS RESTRICTIVE FOR DELETE TO authenticated
  USING (squiroo_mutation.unscoped_notification_write_ok(household_id));
CREATE POLICY strict_notification_insert ON public.notification_personal_state AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (squiroo_mutation.unscoped_notification_write_ok(household_id));
CREATE POLICY strict_notification_update ON public.notification_personal_state AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (squiroo_mutation.unscoped_notification_write_ok(household_id))
  WITH CHECK (squiroo_mutation.unscoped_notification_write_ok(household_id));
CREATE POLICY strict_notification_delete ON public.notification_personal_state AS RESTRICTIVE FOR DELETE TO authenticated
  USING (squiroo_mutation.unscoped_notification_write_ok(household_id));

-- Preserve the exact existing typed request/actor/lock and original DML.
-- Move it behind a narrow private definer (same trusted table owner) rather
-- than exposing a generic marker or loosening RLS. The original INVOKER
-- facade delegates only to its matching helper. Reads retain their RLS.
DO $writers$
DECLARE target regprocedure; helper regprocedure; expected_hash text; after_hash text;
  declaration text; wrapper_source text; definition text; previous_source text; current_source text;
  previous_owner oid; current_owner oid; previous_acl aclitem[]; current_acl aclitem[];
  previous_config text[]; current_config text[]; is_definer boolean;
BEGIN
  FOR target,expected_hash,after_hash,declaration,wrapper_source IN VALUES
    ('public.membership_write_notification_preferences(uuid,uuid,integer,integer,integer,boolean,boolean,boolean,boolean,boolean)'::regprocedure,'4e69be65d726058dcc6e75705d5e585a850f011d73129ecfc0f661573b9e9a8c','a133384356ec8bd0565b263367ad8c11b12ea32c1994f99625a9300d08130b15',
      $decl$CREATE FUNCTION squiroo_mutation.write_notification_preferences_scoped(p_household_id uuid,p_membership_id uuid,
  p_expiry_days integer,p_freezer_days integer,p_offer_days integer,p_expiry boolean,p_freezer boolean,p_low boolean,p_restock boolean,p_offer boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp$decl$,
      $wrapper$
BEGIN
  RETURN squiroo_mutation.write_notification_preferences_scoped(p_household_id,p_membership_id,p_expiry_days,p_freezer_days,p_offer_days,p_expiry,p_freezer,p_low,p_restock,p_offer);
END;
$wrapper$),
    ('public.membership_write_notification_state(uuid,uuid,text,text,timestamptz,timestamptz)'::regprocedure,'3251eabf3075a55068bd9c99da3f67340f88615cbd80f1b9c0ebf8d32cb74b05','ea8abb0fef101bfd0dc58802461f6ead423e5cd57015163f91f32ef1e7f68211',
      $decl$CREATE FUNCTION squiroo_mutation.write_notification_state_scoped(p_household_id uuid,p_membership_id uuid,
  p_notification_key text,p_status text,p_changed_at timestamptz,p_snoozed_until timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp$decl$,
      $wrapper$
BEGIN
  RETURN squiroo_mutation.write_notification_state_scoped(p_household_id,p_membership_id,p_notification_key,p_status,p_changed_at,p_snoozed_until);
END;
$wrapper$)
  LOOP
    SELECT prosrc,proowner,proacl,proconfig,prosecdef INTO STRICT previous_source,previous_owner,previous_acl,previous_config,is_definer
      FROM pg_proc WHERE oid=target;
    IF is_definer OR previous_owner IS DISTINCT FROM (SELECT oid FROM pg_roles WHERE rolname=current_user)
      OR previous_config IS DISTINCT FROM ARRAY['search_path=pg_catalog, pg_temp']::text[]
      OR encode(sha256(convert_to(previous_source,'UTF8')),'hex') IS DISTINCT FROM expected_hash
      OR NOT has_function_privilege('authenticated',target,'EXECUTE')
      OR has_function_privilege('anon',target,'EXECUTE') OR has_function_privilege('service_role',target,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected notification writer source or ACL: %',target;
    END IF;
    -- The declaration is one of two fixed strings, never caller supplied.
    EXECUTE declaration||' AS '||quote_literal(previous_source);
    IF target='public.membership_write_notification_preferences(uuid,uuid,integer,integer,integer,boolean,boolean,boolean,boolean,boolean)'::regprocedure THEN
      REVOKE ALL ON FUNCTION squiroo_mutation.write_notification_preferences_scoped(uuid,uuid,integer,integer,integer,boolean,boolean,boolean,boolean,boolean) FROM PUBLIC,anon,authenticated,service_role;
      GRANT EXECUTE ON FUNCTION squiroo_mutation.write_notification_preferences_scoped(uuid,uuid,integer,integer,integer,boolean,boolean,boolean,boolean,boolean) TO authenticated;
      helper:='squiroo_mutation.write_notification_preferences_scoped(uuid,uuid,integer,integer,integer,boolean,boolean,boolean,boolean,boolean)'::regprocedure;
    ELSE
      REVOKE ALL ON FUNCTION squiroo_mutation.write_notification_state_scoped(uuid,uuid,text,text,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
      GRANT EXECUTE ON FUNCTION squiroo_mutation.write_notification_state_scoped(uuid,uuid,text,text,timestamptz,timestamptz) TO authenticated;
      helper:='squiroo_mutation.write_notification_state_scoped(uuid,uuid,text,text,timestamptz,timestamptz)'::regprocedure;
    END IF;
    IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=helper AND prosecdef AND proowner=previous_owner
          AND proconfig=previous_config AND prosrc=previous_source)
      OR NOT has_function_privilege('authenticated',helper,'EXECUTE')
      OR has_function_privilege('anon',helper,'EXECUTE') OR has_function_privilege('service_role',helper,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected private notification writer: %',helper;
    END IF;
    IF encode(sha256(convert_to(wrapper_source,'UTF8')),'hex') IS DISTINCT FROM after_hash THEN
      RAISE EXCEPTION 'Unexpected notification wrapper replacement';
    END IF;
    definition:=pg_get_functiondef(target);
    IF length(definition)-length(replace(definition,previous_source,''))<>length(previous_source) THEN
      RAISE EXCEPTION 'Unexpected notification source definition';
    END IF;
    EXECUTE replace(definition,previous_source,wrapper_source);
    SELECT prosrc,proowner,proacl,proconfig,prosecdef INTO STRICT current_source,current_owner,current_acl,current_config,is_definer
      FROM pg_proc WHERE oid=target;
    IF is_definer OR previous_owner IS DISTINCT FROM current_owner OR previous_acl IS DISTINCT FROM current_acl
      OR previous_config IS DISTINCT FROM current_config
      OR encode(sha256(convert_to(current_source,'UTF8')),'hex') IS DISTINCT FROM after_hash THEN
      RAISE EXCEPTION 'Notification wrapper changed unexpected privileges: %',target;
    END IF;
  END LOOP;
END $writers$;
COMMIT;
