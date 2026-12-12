import { requireId, requireCount, optionalDate } from './batchValidation.js';
import { selectCookedBatches } from './batchSelection.js';
import { transferCookedBatch } from './batchTransfer.js';

// Collect active allocations from the authoritative plan, not from the UI.
export function cookedReservations(data, recipeId) {
  const batches = new Map(data.cookedBatches.map(batch => [batch.id, batch]));
  const allocations = [];
  for (const plan of data.plan) {
    if (plan.done === true || plan.recipeId !== recipeId) continue;
    if (plan.done !== false || !Array.isArray(plan.allocations)) throw new Error('Invalid active plan');
    const seen = new Set();
    let total = 0;
    for (const allocation of plan.allocations) {
      const batch = batches.get(allocation.batchId);
      if (!batch || batch.recipeId !== recipeId || seen.has(batch.id)) throw new Error('Invalid reservation batch');
      seen.add(batch.id);
      const count = requireCount(requireCount(allocation.medium) + requireCount(allocation.small));
      if (!count) throw new Error('Empty allocation');
      total = requireCount(total + count);
      allocations.push(allocation);
    }
    if (!total || total !== requireCount(plan.portions)) throw new Error('Invalid reservation total');
  }
  // Validate both sizes, including aggregate reservations across plans.
  selectCookedBatches(data.cookedBatches, recipeId, 'M', allocations);
  return allocations;
}
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}

export function applyCookedBatchOperation(source, request) {
  const { action, recipeId, operationId, timestamp, actorName } = request;
  requireId(recipeId);
  requireId(operationId);
  if (source.stock?.length || source.freezerMeals?.length) throw new Error('Legacy records require migration');
  if (typeof timestamp !== 'string' || !Number.isFinite(Date.parse(timestamp)) || new Date(timestamp).toISOString() !== timestamp || typeof actorName !== 'string') throw new TypeError('Invalid operation metadata');
  const data = structuredClone(source);
  const ids = new Set();
  for (const key of ['products', 'stockBatches', 'recipes', 'cookedBatches', 'cooks', 'plan', 'freezerLog', 'catalog', 'categories', 'purchases', 'shopping']) {
    for (const row of data[key] ?? []) {
      requireId(row.id);
      if (ids.has(row.id)) throw new Error('Duplicate household identifier');
      ids.add(row.id);
    }
  }
  const recipe = data.recipes.find(row => row.id === recipeId);
  if (!recipe) throw new Error('Unknown recipe');
  const childId = 'cooked-batch:' + operationId;
  const prefix = 'cooked-operation:' + operationId + ':';
  if (ids.has(childId) || [...ids].some(id => id.startsWith(prefix))) throw new Error('Operation identity already used');
  const reserved = cookedReservations(data, recipeId);
  const movements = [];
  function record(batch, type, qty, details) {
    movements.push({ id: prefix + (movements.length + 1), ts: timestamp, by: actorName, count: 1,
      scope: 'freezer', type, name: recipe.name, recipeId, batchId: batch.id,
      unit: 'Portionen', location: batch.location ?? null, qty, ...details });
  }
  for (const batch of data.cookedBatches.filter(row => row.recipeId === recipeId)) {
    optionalDate(batch.preparedOn);
    optionalDate(batch.frozenOn);
  }
  if (action === 'consume') {
    const { size, batchId } = request;
    let remaining = requireCount(request.quantity);
    if (!remaining) throw new Error('Empty consumption');
    const selection = selectCookedBatches(data.cookedBatches, recipeId, size, reserved)
      .filter(batch => batchId === null || batch.batchId === requireId(batchId));
    const field = size === 'M' ? 'medium' : 'small';
    for (const entry of selection) {
      if (!remaining) break;
      const batch = data.cookedBatches.find(row => row.id === entry.batchId);
      const quantity = Math.min(remaining, entry.available);
      batch[field] -= quantity;
      remaining -= quantity;
      record(batch, 'out', quantity, { note: 'Verbraucht', [field]: quantity });
    }
    if (remaining) throw new Error('Insufficient unreserved portions');
  } else if (action === 'move') {
    const original = data.cookedBatches.find(row => row.id === requireId(request.batchId) && row.recipeId === recipeId);
    if (!original || JSON.stringify(canonical(original)) !== JSON.stringify(canonical(request.expected))) throw new Error('Cooked batch changed; review transfer');
    data.cookedBatches = transferCookedBatch(data.cookedBatches, { ...request, childId }, reserved);
    const destination = data.cookedBatches.find(row => row.id === childId) ?? data.cookedBatches.find(row => row.id === original.id);
    record(destination, 'move', request.medium + request.small, { note: 'Charge verschoben', sourceBatchId: original.id,
      sourceLocation: original.location ?? null, sourceBox: original.box ?? '', box: destination.box,
      medium: request.medium, small: request.small });
  } else throw new Error('Unknown cooked batch operation');
  data.freezerLog = [...movements, ...data.freezerLog];
  return { data, movements };
}
