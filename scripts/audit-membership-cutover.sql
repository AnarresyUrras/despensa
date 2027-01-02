-- Read-only metadata inventory for #322. Disposable database first.
-- No business rows, function bodies, policy expressions, keys or secret values.
-- Effective grants are not proof of API exposure or actual RLS behavior.
BEGIN TRANSACTION READ ONLY;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL statement_timeout = '30s';

-- Callable app routines, including effective PUBLIC/inherited grants.
-- Include every public routine with any API-role grant; do not infer which
-- are harmless from the routine name. Private helper schemas are listed too.
SELECT n.nspname AS schema_name, p.proname AS routine_name,
       pg_get_function_identity_arguments(p.oid) AS identity_arguments,
       p.prokind AS kind, p.prosecdef AS security_definer,
       has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
       has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute,
       has_function_privilege('service_role',p.oid,'EXECUTE') AS service_execute
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname IN ('public','squiroo_mutation','squiroo_sync','squiroo_beta')
  AND p.prokind IN ('f','p')
  AND (has_function_privilege('anon',p.oid,'EXECUTE')
    OR has_function_privilege('authenticated',p.oid,'EXECUTE')
    OR has_function_privilege('service_role',p.oid,'EXECUTE'))
ORDER BY 1,2,3;

-- Table/view effective grants including column-only grants where applicable.
SELECT n.nspname AS schema_name, c.relname AS relation_name,
       c.relkind AS relation_kind, c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS rls_forced,
       coalesce(c.reloptions @> ARRAY['security_invoker=true'],false) AS invoker_view,
       r.rolname AS api_role,
       has_any_column_privilege(r.oid,c.oid,'SELECT') AS read_allowed,
       has_any_column_privilege(r.oid,c.oid,'INSERT') AS insert_allowed,
       has_any_column_privilege(r.oid,c.oid,'UPDATE') AS update_allowed,
       has_table_privilege(r.oid,c.oid,'DELETE') AS delete_allowed,
       has_table_privilege(r.oid,c.oid,'TRUNCATE') AS truncate_allowed
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
CROSS JOIN pg_roles r
WHERE n.nspname IN ('public','squiroo_mutation','squiroo_sync','squiroo_beta','storage','realtime')
  AND c.relkind IN ('r','p','v','m','f')
  AND r.rolname IN ('anon','authenticated','service_role')
ORDER BY 1,2,6;

SELECT schemaname, tablename, policyname, permissive, roles, cmd
FROM pg_policies
WHERE schemaname IN ('public','squiroo_mutation','squiroo_sync','squiroo_beta','storage','realtime')
ORDER BY 1,2,3;

SELECT n.nspname AS schema_name, c.relname AS relation_name,
       t.tgname AS trigger_name, t.tgenabled AS enabled,
       f.nspname AS routine_schema, p.proname AS routine_name
FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
JOIN pg_namespace n ON n.oid=c.relnamespace
JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace f ON f.oid=p.pronamespace
WHERE NOT t.tgisinternal AND n.nspname IN ('public','storage','realtime')
ORDER BY 1,2,3;

SELECT pubname, schemaname, tablename
FROM pg_publication_tables ORDER BY 1,2,3;

SELECT r.rolname, r.rolsuper, r.rolbypassrls,
       n.nspname AS schema_name,
       has_schema_privilege(r.oid,n.oid,'USAGE') AS schema_usage,
       has_schema_privilege(r.oid,n.oid,'CREATE') AS schema_create
FROM pg_roles r CROSS JOIN pg_namespace n
WHERE r.rolname IN ('anon','authenticated','service_role')
  AND n.nspname IN ('public','squiroo_mutation','squiroo_sync','squiroo_beta','storage','realtime')
ORDER BY 1,4;

-- Provider capability detection; names alone are not authorization.
SELECT p.oid::regprocedure::text AS storage_operation_helper
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='storage' AND p.proname IN ('allow_only_operation','allow_any_operation')
ORDER BY 1;
ROLLBACK;
