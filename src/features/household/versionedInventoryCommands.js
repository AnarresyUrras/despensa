import { createMasterDataWorkflow } from '../../services/masterDataWorkflow.js';
import { requireCompatibleStockUnit } from '../../domain/stockBatches.js';
import { createStockBatchWorkflow } from '../../services/stockBatchWorkflow.js';
import { createCookedBatchWorkflow } from '../../services/cookedBatchWorkflow.js';
import { createBatchCookingWorkflow } from '../../services/batchCookingWorkflow.js';
import { createBatchPlanWorkflow } from '../../services/batchPlanWorkflow.js';
import { createBatchPurchaseWorkflow } from '../../services/batchPurchaseWorkflow.js';
import { allocatePlanPortions } from '../../domain/batchPlanning.js';

// Always use the raw records, not the derived presentation fields, as preconditions.
export function buildVersionedInventoryCommand(householdId, snapshot, command, id) {
  if (snapshot?.domainVersion !== 2 || !Array.isArray(snapshot.rows)) throw new Error('Versioned inventory required');
  const records = kind => snapshot.rows.filter(row => row.kind === kind).map(row => row.data);
  const find = (kind, key) => {
    const item = records(kind).find(row => row.id === key);
    if (!item) throw new Error('Record no longer exists');
    return item;
  };
  const payload = { domainVersion: 2, ...command.payload };
  if (command.type === 'master') {
    payload.expected = payload.id === null ? null : find(payload.kind, payload.id);
    for (const ingredient of payload.changes.ingredients ?? []) {
      if (ingredient.productId === null) continue;
      const product = find('product', ingredient.productId);
      requireCompatibleStockUnit(product.unit, ingredient.unit ?? product.unit);
    }
    return createMasterDataWorkflow(householdId, payload, id);
  }
  if (command.type === 'stock') {
    const product = find('product', payload.productId);
    if (payload.action === 'receive') payload.unit = product.unit;
    if (payload.action === 'move') payload.expected = find('stock_batch', payload.batchId);
    if (payload.batchId != null && find('stock_batch', payload.batchId).productId !== product.id) throw new Error('Wrong stock batch');
    return createStockBatchWorkflow(householdId, payload, id);
  }
  if (command.type === 'freezer') {
    find('recipe', payload.recipeId);
    if (payload.action === 'move') payload.expected = find('cooked_batch', payload.batchId);
    if (payload.batchId != null && find('cooked_batch', payload.batchId).recipeId !== payload.recipeId) throw new Error('Wrong cooked batch');
    return createCookedBatchWorkflow(householdId, payload, id);
  }
  if (command.type === 'cook') {
    find('recipe', payload.recipeId);
    if (payload.cookId !== null && find('cook', payload.cookId).recipeId !== payload.recipeId) throw new Error('Wrong cooking slot');
    return createBatchCookingWorkflow(householdId, payload, id);
  }
  if (command.type === 'purchase') {
    payload.unit = find('product', payload.productId).unit;
    return createBatchPurchaseWorkflow(householdId, payload, id);
  }
  if (command.type === 'plan') {
    const plan = records('plan').find(row => row.id === 'plan:' + payload.date) ?? null;
    payload.expected = plan;
    if (payload.action === 'save') {
      const { medium, small } = payload;
      delete payload.medium;
      delete payload.small;
      payload.allocations = allocatePlanPortions({ recipes: records('recipe'), cookedBatches: records('cooked_batch'), plan: records('plan') }, { recipeId: payload.recipeId, date: payload.date, medium, small });
    }
    return createBatchPlanWorkflow(householdId, payload, id);
  }
  throw new Error('Unknown inventory command');
}
