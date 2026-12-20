-- BUG-143: read-only deployment check, safe before or after installation.
-- It reports object availability/privileges, not household content.
WITH expected(signature, api_access, security_definer) AS (
  VALUES
    ('public.get_household_storage_contract(uuid)', true, true),
    ('public.confirm_reviewed_shopping_purchase(uuid,uuid,jsonb)', true, true),
    ('public.register_reviewed_receipt_purchase(uuid,uuid,jsonb)', true, true),
    ('public._reviewed_purchase_remaining(jsonb,jsonb,numeric)', false, false),
    ('public._credit_reviewed_purchase_line(uuid,text,text,jsonb,jsonb,jsonb,text)', false, false)
), actual AS (
  SELECT expected.*, to_regprocedure(signature)::oid AS function_oid FROM expected
)
SELECT signature,
  CASE
    WHEN function_oid IS NULL THEN 'MISSING'
    WHEN p.prosecdef IS DISTINCT FROM security_definer
      OR has_function_privilege('authenticated',function_oid,'EXECUTE') IS DISTINCT FROM api_access
      OR has_function_privilege('anon',function_oid,'EXECUTE')
      OR has_function_privilege('service_role',function_oid,'EXECUTE') THEN 'CHECK PRIVILEGES'
    ELSE 'PASS'
  END AS result
FROM actual LEFT JOIN pg_catalog.pg_proc p ON p.oid=function_oid
ORDER BY signature;

SELECT expected.table_name,
  CASE WHEN EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger t
      WHERE t.tgrelid=to_regclass('public.'||expected.table_name)
        AND t.tgname='aa_storage_contract_guard'
        AND t.tgenabled IN ('O','A')
        AND NOT t.tgisinternal
  ) THEN 'PASS' ELSE 'MISSING OR DISABLED' END AS storage_guard
FROM (VALUES ('household_items'),('household_data'),('inventory_operations'),
  ('inventory_consumption_rules'),('inventory_restock_episodes')) AS expected(table_name)
ORDER BY expected.table_name;
