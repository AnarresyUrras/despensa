import { buildInventoryReadModel } from '../../domain/inventoryReadModel.js';
import { projectBatchShopping } from '../../domain/batchShopping.js';

// A projection only: no legacy adapters, persistent writes or RPC calls.
export function buildVersionedInventoryPreview(snapshot, day, now) {
  const inventory = buildInventoryReadModel(snapshot, day);
  const records = kind => snapshot.rows.filter(row => row.kind === kind)
    .map(row => structuredClone(row.data));
  const plans = records('plan');
  const cooks = records('cook');
  const shopping = projectBatchShopping({
    products: records('product'), stockBatches: records('stock_batch'),
    recipes: records('recipe'), cooks, shopping: records('shopping')
  }, day, now);
  return {
    ...inventory, plans, cooks, shopping,
    purchases: records('purchase'), catalog: records('catalog'),
    movements: records('log').sort((a, b) => String(b.ts ?? '').localeCompare(String(a.ts ?? '')))
  };
}
