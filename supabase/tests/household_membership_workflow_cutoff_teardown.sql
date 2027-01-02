BEGIN;
DO $restore$
DECLARE original text;
BEGIN
 IF to_regnamespace('squiroo_workflow_test') IS NULL THEN RETURN; END IF;
 SELECT definition INTO STRICT original FROM squiroo_workflow_test.original_definition;
 EXECUTE original;
 IF pg_get_functiondef('public.add_normalized_manual_shopping_item(uuid,uuid,jsonb)'::regprocedure)<>original THEN
   RAISE EXCEPTION 'Original legacy RPC not restored';
 END IF;
END
$restore$;
DROP FUNCTION IF EXISTS public.test_scoped_shopping_cutoff(uuid,uuid,uuid,jsonb);
DROP FUNCTION IF EXISTS public.test_unscoped_shopping_cutoff(uuid,uuid,jsonb);
DROP SCHEMA IF EXISTS squiroo_workflow_test CASCADE;
NOTIFY pgrst,'reload schema';
COMMIT;
