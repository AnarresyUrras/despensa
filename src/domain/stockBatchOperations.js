import { optionalDate, requireCount, requireId } from './batchValidation.js';
import { createStockBatch, requireCompatibleStockUnit } from './stockBatches.js';
import { selectStockBatches } from './batchSelection.js';
import { transferStockBatch } from './batchTransfer.js';

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}

// Pure transition over canonical v2 data. The server independently validates
// and serializes the same intent; this function never writes storage.
export function applyStockBatchOperation(source, request) {
  const { action, productId, operationId, asOf, timestamp, actorName } = request;
  requireId(productId);
  requireId(operationId);
  const day = optionalDate(asOf);
  if (!day || typeof timestamp !== 'string' || !Number.isFinite(Date.parse(timestamp)) ||
      new Date(timestamp).toISOString() !== timestamp || typeof actorName !== 'string') {
    throw new TypeError('Invalid stock operation metadata');
  }
  if (source.stock?.length || source.freezerMeals?.length) throw new Error('Legacy records require migration');
  const data = structuredClone(source);
  const ids = new Set();
  for (const key of ['products', 'stockBatches', 'recipes', 'cookedBatches', 'cooks',
    'plan', 'freezerLog', 'catalog', 'categories', 'purchases', 'shopping']) {
    for (const record of data[key] ?? []) {
      requireId(record.id);
      if (ids.has(record.id)) throw new RangeError('Duplicate household identifier');
      ids.add(record.id);
    }
  }
  const product = data.products.find(item => item.id === productId);
  if (!product) throw new RangeError('Unknown product');
  requireCompatibleStockUnit(product.unit, product.unit);
  const batchId = 'stock-batch:' + operationId;
  const prefix = 'stock-operation:' + operationId + ':';
  if (ids.has(batchId) || [...ids].some(id => id.startsWith(prefix))) throw new RangeError('Stock operation identity already used');
  const eligible = selectStockBatches(data.stockBatches, productId, day);
  const productTotal = data.stockBatches.filter(batch => batch.productId === productId)
    .reduce((sum, batch) => requireCount(sum + batch.closed + batch.opened), 0);
  const movements = [];
  function record(batch, type, quantity, details) {
    movements.push({ id: prefix + (movements.length + 1), ts: timestamp, by: actorName,
      count: 1, scope: 'stock', type, name: product.name, productId, batchId: batch.id,
      unit: product.unit, location: batch.location ?? null, qty: quantity, ...details });
  }
  if (action === 'receive') {
    requireCompatibleStockUnit(product.unit, request.unit);
    const batch = createStockBatch({ id: batchId, productId, closed: request.closed, opened: request.opened,
      expiry: request.expiry, location: request.location, notes: request.notes });
    requireCount(productTotal + batch.closed + batch.opened);
    data.stockBatches.push(batch);
    record(batch, 'in', batch.closed + batch.opened, { note: 'Neue Charge', closed: batch.closed, opened: batch.opened });
  } else if (action === 'open' || action === 'consume') {
    const which = action === 'open' ? 'closed' : request.which;
    if (!['closed', 'opened'].includes(which)) throw new RangeError('Invalid stock quantity kind');
    let remaining = requireCount(request.quantity);
    if (!remaining) throw new RangeError('Empty operation');
    const selection = request.batchId == null ? eligible : eligible.filter(item => item.batchId === requireId(request.batchId));
    for (const selected of selection) {
      if (!remaining) break;
      const batch = data.stockBatches.find(item => item.id === selected.batchId);
      const quantity = Math.min(remaining, batch[which]);
      if (!quantity) continue;
      batch[which] -= quantity;
      remaining -= quantity;
      if (action === 'open') {
        batch.opened = requireCount(batch.opened + quantity);
        record(batch, 'open', quantity, { note: 'Packung geöffnet', closedDelta: -quantity, openedDelta: quantity });
      } else {
        record(batch, 'out', quantity, { note: 'Verbraucht', [which]: quantity });
      }
    }
    if (remaining) throw new RangeError('Insufficient eligible stock');
  } else if (action === 'move') {
    const original = data.stockBatches.find(item => item.id === requireId(request.batchId) && item.productId === productId);
    if (!original || JSON.stringify(canonical(original)) !== JSON.stringify(canonical(request.expected))) {
      throw new RangeError('Stock batch changed; review transfer');
    }
    data.stockBatches = transferStockBatch(data.stockBatches, { ...request, childId: batchId });
    const destination = data.stockBatches.find(item => item.id === batchId) ?? data.stockBatches.find(item => item.id === original.id);
    record(destination, 'move', request.closed + request.opened, { note: 'Charge verschoben', sourceBatchId: original.id,
      sourceLocation: original.location ?? null, closed: request.closed, opened: request.opened });
  } else {
    throw new RangeError('Unknown stock operation');
  }
  data.freezerLog = [...movements, ...data.freezerLog];
  return { data, movements };
}
