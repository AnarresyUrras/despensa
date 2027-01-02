-- Disposable CI proof only: test the guard inside one real legacy definer
-- RPC without changing its OID, business logic or ACL. Never a migration.
BEGIN;
DO $guard$
BEGIN
 IF EXISTS(SELECT 1 FROM public.households) OR EXISTS(SELECT 1 FROM auth.users) THEN
   RAISE EXCEPTION 'Empty disposable stack required';
 END IF;
END
$guard$;
CREATE SCHEMA squiroo_workflow_test;
REVOKE ALL ON SCHEMA squiroo_workflow_test FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE squiroo_workflow_test.strict_homes (
 household_id uuid PRIMARY KEY REFERENCES public.households(id) ON DELETE CASCADE
);
CREATE TABLE squiroo_workflow_test.markers (
 household_id uuid PRIMARY KEY REFERENCES public.households(id) ON DELETE CASCADE,
 transaction_id xid8 NOT NULL,
 actor_id uuid NOT NULL,
 membership_id uuid NOT NULL,
 operation_id uuid NOT NULL,
 workflow text NOT NULL
);
CREATE TABLE squiroo_workflow_test.original_definition (definition text NOT NULL);
ALTER TABLE squiroo_workflow_test.strict_homes ENABLE ROW LEVEL SECURITY;
ALTER TABLE squiroo_workflow_test.markers ENABLE ROW LEVEL SECURITY;
ALTER TABLE squiroo_workflow_test.original_definition ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA squiroo_workflow_test FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION squiroo_workflow_test.require_scope(hid uuid,op uuid,workflow_name text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM squiroo_workflow_test.strict_homes WHERE household_id=hid)
 AND NOT EXISTS (
   SELECT 1 FROM squiroo_workflow_test.markers s
   JOIN public.household_members m ON m.household_id=s.household_id
     AND m.user_id=s.actor_id AND m.membership_id=s.membership_id
   WHERE s.household_id=hid AND s.actor_id=auth.uid() AND s.operation_id=op
    AND s.workflow=workflow_name AND s.transaction_id=pg_current_xact_id_if_assigned()
    AND squiroo_mutation.allow_membership_session(hid)
 ) THEN RAISE EXCEPTION 'Scoped workflow required' USING ERRCODE='42501'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION squiroo_workflow_test.require_scope(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

-- Preserve the actual legacy RPC metadata/OID; insert exactly one guard
-- after its existing locks, before payload validation and receipt lookup.
-- Reject an unexpected body rather than guessing how to patch it.
DO $patch$
DECLARE original text; guarded text;
 needle constant text:='  IF jsonb_typeof(p_payload) IS DISTINCT FROM ''object'' OR p_payload-''name''<>''{}''::jsonb';
BEGIN
 SELECT pg_get_functiondef('public.add_normalized_manual_shopping_item(uuid,uuid,jsonb)'::regprocedure) INTO original;
 IF length(original)-length(replace(original,needle,'')) <> length(needle)
 OR strpos(original,'FOR NO KEY UPDATE')=0
 OR strpos(original,'FOR NO KEY UPDATE')>=strpos(original,needle)
 OR strpos(original,'SELECT * INTO prior')<=strpos(original,needle) THEN
   RAISE EXCEPTION 'Unexpected legacy RPC definition';
 END IF;
 INSERT INTO squiroo_workflow_test.original_definition VALUES(original);
 guarded:=replace(original,needle,
   '  PERFORM squiroo_workflow_test.require_scope(p_household_id,p_operation_id,action_name);'||chr(10)||needle);
 EXECUTE guarded;
END
$patch$;

-- No public marker-minting endpoint: only this fixed test workflow can
-- begin a scope, execute the single guarded business action, then close it.
CREATE FUNCTION public.test_scoped_shopping_cutoff(hid uuid,mid uuid,op uuid,payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE receipt jsonb;
BEGIN
 IF op IS NULL THEN RAISE EXCEPTION 'Operation ID required' USING ERRCODE='22023'; END IF;
 PERFORM squiroo_mutation.lock_scope(hid,mid,op);
 INSERT INTO squiroo_workflow_test.markers VALUES(hid,pg_current_xact_id(),auth.uid(),mid,op,'add_normalized_manual_shopping_item');
 receipt:=public.add_normalized_manual_shopping_item(hid,op,payload);
 DELETE FROM squiroo_workflow_test.markers WHERE household_id=hid AND transaction_id=pg_current_xact_id()
   AND actor_id=auth.uid() AND operation_id=op AND membership_id=mid;
 IF NOT FOUND THEN RAISE EXCEPTION 'Missing private scope' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('receipt',receipt,'pid',pg_backend_pid());
END;
$$;
-- Test-only diagnostic: same client requests a legacy retry through an
-- INVOKER wrapper to identify physical backend reuse without minting scope.
CREATE FUNCTION public.test_unscoped_shopping_cutoff(hid uuid,op uuid,payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM public.add_normalized_manual_shopping_item(hid,op,payload);
 RETURN jsonb_build_object('denied',false,'pid',pg_backend_pid());
EXCEPTION WHEN insufficient_privilege THEN
 RETURN jsonb_build_object('denied',true,'pid',pg_backend_pid());
END;
$$;
REVOKE ALL ON FUNCTION public.test_scoped_shopping_cutoff(uuid,uuid,uuid,jsonb),
 public.test_unscoped_shopping_cutoff(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.test_scoped_shopping_cutoff(uuid,uuid,uuid,jsonb),
 public.test_unscoped_shopping_cutoff(uuid,uuid,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
