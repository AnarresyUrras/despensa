-- Read-only inspection of the deployed write path. Run against Test first.
-- Return definitions, not household data or authentication secrets.
SELECT
  n.nspname AS schema_name,
  c.relname AS table_name,
  t.tgname AS trigger_name,
  t.tgenabled AS enabled,
  pg_get_triggerdef(t.oid) AS trigger_definition,
  pg_get_functiondef(t.tgfoid) AS function_definition
FROM pg_catalog.pg_trigger t
JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('household_items', 'inventory_operations',
    'inventory_consumption_rules', 'inventory_restock_episodes')
  AND NOT t.tgisinternal
ORDER BY c.relname, t.tgname;

SELECT table_name, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('inventory_operations', 'household_items', 'household_storage_contracts')
ORDER BY table_name, ordinal_position;

SELECT c.relname AS table_name, con.conname, pg_get_constraintdef(con.oid) AS definition
FROM pg_catalog.pg_constraint con
JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('inventory_operations', 'household_items', 'household_storage_contracts')
ORDER BY c.relname, con.conname;
