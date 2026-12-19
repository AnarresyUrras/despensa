-- BUG-143: read-only full household export for the offline transformation planner.
-- Replace the placeholder with YOUR household UUID. No schema or data changes.
-- Download the single result as JSON and keep it outside the repository.
-- Do not post the exported JSON: it contains complete private row contents.
-- This is NOT a backup of all dependent tables or permission to apply a migration.
WITH target AS (
  SELECT id FROM public.households
  WHERE id = '00000000-0000-0000-0000-000000000000'::uuid
),
selected_rows AS (
  SELECT i.household_id, i.id, i.kind, i.data
  FROM public.household_items i JOIN target t ON t.id = i.household_id
), reference_payloads AS (
  -- Audit full active records and idempotency receipts; do not export the receipts.
  -- Remove only each catalogue row's own identity, not any other fields.
  SELECT CASE WHEN i.kind = 'catalog' THEN i.data - 'id' ELSE i.data END AS payload
  FROM public.household_items i JOIN target t ON t.id = i.household_id
  UNION ALL
  SELECT o.request FROM public.inventory_operations o JOIN target t ON t.id = o.household_id
  UNION ALL
  SELECT o.result FROM public.inventory_operations o JOIN target t ON t.id = o.household_id
), catalogue_references AS (
  -- A quoted JSON token can be a key or a scalar value at any nesting depth.
  -- Conservative text matching may retain extra records; never discard those.
  SELECT c.id FROM selected_rows c
  WHERE c.kind = 'catalog' AND EXISTS (
    SELECT 1 FROM reference_payloads p
    WHERE strpos(p.payload::text, to_jsonb(c.id)::text) > 0
  )
)
SELECT jsonb_build_object(
  'schemaVersion', 4,
  'catalogReferenceIds', coalesce((SELECT jsonb_agg(c.id ORDER BY c.id)
                                    FROM catalogue_references c), '[]'::jsonb),
  'householdId', t.id,
  'rowCount', (SELECT count(*) FROM selected_rows),
  'rows', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.kind, r.id)
                    FROM selected_rows r), '[]'::jsonb),
  'consumptionRules', coalesce((
    SELECT jsonb_agg(jsonb_build_object('stockId', r.stock_id, 'stockUnit', r.stock_unit) ORDER BY r.stock_id)
    FROM public.inventory_consumption_rules r WHERE r.household_id = t.id
  ), '[]'::jsonb),
  'restockEpisodeCount', (SELECT count(*) FROM public.inventory_restock_episodes e WHERE e.household_id = t.id),
  'inventoryOperationCount', (SELECT count(*) FROM public.inventory_operations o WHERE o.household_id = t.id),
  'archivePending', EXISTS (
    SELECT 1 FROM public.household_data h
    WHERE h.household_id = t.id AND h.data <> '{}'::jsonb
      AND h.data->'migrated' IS DISTINCT FROM 'true'::jsonb
  )
) AS preflight_input
FROM target t;
