import { requireId, requireCount, optionalDate } from './batchValidation.js';
import { appendCookedBatch } from './cookedBatches.js';
import { selectStockBatches } from './batchSelection.js';
import { requireCompatibleStockUnit } from './stockBatches.js';

// A pure v2 transition, not an RPC or an outbox submission. Persist the entire
// returned state atomically; the server must independently enforce the rules.
export function completeBatchCooking(source, input) {
  const { recipeId, cookId, operationId, medium, small, preparedOn, frozenOn,
    location, box, timestamp, actorName } = input;
  requireId(recipeId);
  requireId(operationId);
  requireCount(medium);
  requireCount(small);
  const total = medium + small;
  const day = optionalDate(preparedOn);
  const frozen = optionalDate(frozenOn);
  if (!Number.isSafeInteger(total) || !day || (frozen && frozen < day)) {
    throw new RangeError('Invalid cooking quantities or dates');
  }
  if (typeof timestamp !== 'string' || !Number.isFinite(Date.parse(timestamp)) ||
      new Date(timestamp).toISOString() !== timestamp || typeof actorName !== 'string') {
    throw new TypeError('Invalid movement metadata');
  }
  if (source.stock?.length || source.freezerMeals?.length) {
    throw new Error('Legacy records require explicit migration');
  }
  const data = structuredClone(source);
  const ids = new Set();
  for (const key of ['products', 'stockBatches', 'recipes', 'cookedBatches', 'cooks',
    'plan', 'freezerLog', 'catalog', 'categories', 'purchases', 'shopping']) {
    for (const item of data[key] ?? []) {
      requireId(item.id);
      if (ids.has(item.id)) throw new RangeError('Duplicate household identifier');
      ids.add(item.id);
    }
  }
  const batchId = 'cooked-batch:' + operationId;
  const movementPrefix = 'batch-cooking:' + operationId + ':';
  if (ids.has(batchId) || [...ids].some(id => id.startsWith(movementPrefix))) {
    throw new RangeError('Cooking operation identity already used');
  }
  const recipe = data.recipes.find(item => item.id === recipeId);
  if (!recipe) throw new RangeError('Unknown recipe');
  if (cookId != null) {
    requireId(cookId);
    if (!data.cooks.some(cook => cook.id === cookId && cook.recipeId === recipeId)) {
      throw new RangeError('Unknown or mismatched cooking slot');
    }
  }
  const movements = [];
  const used = [];
  const missing = [];
  const addMovement = (fields) => {
    const id = movementPrefix + (movements.length + 1);
    if (ids.has(id)) throw new RangeError('Movement identifier collision');
    ids.add(id);
    movements.push({ id, ts: timestamp, by: actorName, count: 1,
      note: 'Gekocht: ' + recipe.name, ...fields });
  };
  for (const ingredient of recipe.ingredients ?? []) {
    const quantity = requireCount(ingredient.qty);
    if (quantity === 0) throw new RangeError('Empty ingredient quantity');
    if (ingredient.productId == null) {
      if (typeof ingredient.name !== 'string' || !ingredient.name.trim()) {
        throw new TypeError('Invalid unlinked ingredient');
      }
      missing.push({ productId: null, name: ingredient.name, qty: quantity });
      continue;
    }
    const product = data.products.find(item => item.id === ingredient.productId);
    if (!product) throw new RangeError('Unknown ingredient product');
    requireCompatibleStockUnit(product.unit, ingredient.unit ?? product.unit);
    let need = quantity;
    const eligible = selectStockBatches(data.stockBatches, product.id, day);
    for (const selected of eligible) {
      if (need === 0) break;
      const batch = data.stockBatches.find(item => item.id === selected.batchId);
      const opened = Math.min(batch.opened, need);
      batch.opened -= opened;
      need -= opened;
      const closed = Math.min(batch.closed, need);
      batch.closed -= closed;
      need -= closed;
      addMovement({ scope: 'stock', type: 'out', name: product.name,
        productId: product.id, batchId: batch.id, qty: opened + closed,
        opened, closed, unit: product.unit, location: batch.location ?? null });
    }
    if (quantity > need) used.push(`${product.name} ×${quantity - need}`);
    if (need > 0) missing.push({ productId: product.id, name: product.name, qty: need });
  }
  if (total > 0) {
    data.cookedBatches = appendCookedBatch(data.cookedBatches, {
      id: batchId, recipeId, medium, small, preparedOn: day, frozenOn: frozen, location, box
    });
    const batch = data.cookedBatches.at(-1);
    addMovement({ scope: 'freezer', type: 'in', name: recipe.name,
      recipeId, batchId, qty: total, medium, small, unit: 'Portionen', location: batch.location });
  }
  if (cookId != null) data.cooks = data.cooks.filter(cook => cook.id !== cookId);
  data.freezerLog = [...movements, ...data.freezerLog];
  return { data, used, missing };
}
