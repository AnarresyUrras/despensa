-- Inspect the exact operation identity and locking contract before adding
-- the v2 purchase RPC. No data or schema changes.
SELECT jsonb_build_object(
  'operation_constraints', (
    SELECT jsonb_agg(pg_get_constraintdef(oid) ORDER BY conname)
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.inventory_operations'::regclass
  ),
  'item_constraints', (
    SELECT jsonb_agg(pg_get_constraintdef(oid) ORDER BY conname)
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.household_items'::regclass
  ),
  'write_functions', (
    SELECT jsonb_agg(jsonb_build_object(
      'name', p.proname, 'signature', pg_get_function_identity_arguments(p.oid),
      'definition', pg_get_functiondef(p.oid)
    ) ORDER BY p.proname, p.oid)
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prokind = 'f'
      AND p.proname IN ('_lock_shopping_decision_write', '_reconcile_shopping_decisions',
        '_guard_consumption_replenishment', '_resolve_restock_after_refill',
        '_assert_legacy_storage_write_allowed', 'register_receipt_purchase')
  )
) AS purchase_preflight;
