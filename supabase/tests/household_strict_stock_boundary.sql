BEGIN;
DO $test$
DECLARE r text; f text; p regprocedure;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) OR EXISTS(SELECT 1 FROM auth.users)
    OR EXISTS(SELECT 1 FROM squiroo_mutation.strict_stock_homes)
    OR EXISTS(SELECT 1 FROM squiroo_mutation.stock_scopes) THEN
    RAISE EXCEPTION 'Empty disposable stack required';
  END IF;
  FOREACH f IN ARRAY ARRAY['strict_stock_homes','stock_scopes'] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=('squiroo_mutation.'||f)::regclass) THEN
      RAISE EXCEPTION 'RLS missing for private scope state';
    END IF;
    FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
      IF has_table_privilege(r,'squiroo_mutation.'||f,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION 'Private scope table exposed';
      END IF;
    END LOOP;
  END LOOP;
  IF (SELECT prosecdef FROM pg_proc WHERE oid='public.run_membership_inventory_workflow(uuid,uuid,uuid,text,jsonb)'::regprocedure)
    OR NOT (SELECT prosecdef FROM pg_proc WHERE oid='squiroo_mutation.run_stock_scope(uuid,uuid,uuid,text,jsonb)'::regprocedure)
    OR has_function_privilege('authenticated','squiroo_mutation.require_stock_scope(uuid,uuid,text)','EXECUTE')
    OR NOT has_function_privilege('authenticated','squiroo_mutation.run_stock_scope(uuid,uuid,uuid,text,jsonb)','EXECUTE')
    OR has_function_privilege('anon','squiroo_mutation.run_stock_scope(uuid,uuid,uuid,text,jsonb)','EXECUTE')
    OR has_function_privilege('service_role','squiroo_mutation.run_stock_scope(uuid,uuid,uuid,text,jsonb)','EXECUTE')
    THEN RAISE EXCEPTION 'Wrong facade/helper privilege'; END IF;
  FOREACH f IN ARRAY ARRAY['create_normalized_manual_stock','create_existing_normalized_stock',
      'edit_normalized_stock','delete_normalized_stock','adjust_normalized_closed_stock'] LOOP
    p:=('public.'||f||'(uuid,uuid,jsonb)')::regprocedure;
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid=p)
      OR NOT has_function_privilege('authenticated',p,'EXECUTE')
      OR has_function_privilege('anon',p,'EXECUTE')
      OR has_function_privilege('service_role',p,'EXECUTE')
      OR strpos(pg_get_functiondef(p),'require_stock_scope')=0
      THEN RAISE EXCEPTION 'Legacy definition or ACL changed for %',f; END IF;
  END LOOP;
END $test$;
ROLLBACK;
SELECT 'PASS: strict stock boundary inactive, exact route security and private scope ACL';
