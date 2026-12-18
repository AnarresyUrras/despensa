BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public._storage_migration_dependency_snapshot(p_household_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
WITH target AS (
  SELECT id FROM public.households
  WHERE id = p_household_id
)
SELECT jsonb_build_object(
  'householdId', t.id,
  'rules', coalesce((
    SELECT jsonb_agg(to_jsonb(r) - 'stock_unit' ORDER BY r.stock_id)
    FROM public.inventory_consumption_rules r WHERE r.household_id = t.id
  ), '[]'::jsonb),
  'ruleUnits', coalesce((
    SELECT jsonb_object_agg(r.stock_id, r.stock_unit)
    FROM public.inventory_consumption_rules r WHERE r.household_id = t.id
  ), '{}'::jsonb),
  'episodes', coalesce((
    SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id)
    FROM public.inventory_restock_episodes e WHERE e.household_id = t.id
  ), '[]'::jsonb),
  'deliveries', coalesce((
    SELECT jsonb_agg(to_jsonb(d) ORDER BY d.episode_id, d.user_id)
    FROM public.inventory_restock_email_deliveries d
    JOIN public.inventory_restock_episodes e ON e.id = d.episode_id
    WHERE e.household_id = t.id
  ), '[]'::jsonb),
  'preferences', coalesce((
    SELECT jsonb_agg(to_jsonb(p) ORDER BY to_jsonb(p)::text)
    FROM public.inventory_restock_email_preferences p WHERE p.household_id = t.id
  ), '[]'::jsonb),
  'operations', coalesce((
    SELECT jsonb_agg(to_jsonb(o) ORDER BY o.operation_id)
    FROM public.inventory_operations o WHERE o.household_id = t.id
  ), '[]'::jsonb),
  'orphanRules', (
    SELECT count(*) FROM public.inventory_consumption_rules r
    WHERE r.household_id = t.id AND NOT EXISTS (
      SELECT 1 FROM public.household_items i
      WHERE i.household_id = r.household_id AND i.id = r.stock_id AND i.kind = 'stock'
    )
  )
) AS dependency_snapshot
FROM target t;

$$;

REVOKE ALL ON FUNCTION public._storage_migration_dependency_snapshot(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
