import { requireId, requireCount, optionalDate } from './batchValidation.js';

// Compare date-only values and IDs without locale-dependent collation.
function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareBatches(a, b) {
  if (a.date === null && b.date !== null) return 1;
  if (a.date !== null && b.date === null) return -1;
  return compareText(a.date, b.date) || compareText(a.batchId, b.batchId);
}

function requireCounts(first, second) {
  requireCount(first);
  requireCount(second);
  if (!Number.isSafeInteger(first + second)) throw new RangeError('Invalid total quantity');
}

function matchingBatches(batches, entityKey, entityId) {
  requireId(entityId);
  const ids = new Set();
  for (const batch of batches) {
    requireId(batch.id);
    requireId(batch[entityKey]);
    if (ids.has(batch.id)) throw new RangeError('Duplicate batch identifier');
    ids.add(batch.id);
  }
  return batches.filter(batch => batch[entityKey] === entityId);
}

// Stock quantities are expressed in the canonical unit of their product.
// This orders eligible batches only; no quantities are changed here.
export function selectStockBatches(batches, productId, asOf) {
  const date = optionalDate(asOf);
  if (date === null) throw new RangeError('A comparison date is required');
  return matchingBatches(batches, 'productId', productId)
    .map(batch => {
      requireCounts(batch.closed, batch.opened);
      return { batchId: batch.id, date: optionalDate(batch.expiry), closed: batch.closed, opened: batch.opened };
    })
    .filter(batch => batch.closed + batch.opened > 0 && (batch.date === null || batch.date >= date))
    .sort(compareBatches)
    .map(({ batchId, closed, opened }) => ({ batchId, closed, opened }));
}

// Reservations are active allocations for the requested recipe, not completed
// plans. Reject contradictory or orphan allocations instead of hiding them.
export function selectCookedBatches(batches, recipeId, size, reservations = []) {
  if (size !== 'M' && size !== 'S') throw new RangeError('Invalid portion size');
  const matching = matchingBatches(batches, 'recipeId', recipeId);
  const byId = new Map(matching.map(batch => {
    requireCounts(batch.medium, batch.small);
    return [batch.id, {
      batchId: batch.id, date: optionalDate(batch.preparedOn),
      medium: batch.medium, small: batch.small
    }];
  }));
  for (const reservation of reservations) {
    requireCounts(reservation.medium, reservation.small);
    const batch = byId.get(reservation.batchId);
    if (!batch) throw new RangeError('Reservation refers to an unknown batch');
    if (reservation.medium > batch.medium || reservation.small > batch.small) {
      throw new RangeError('Reserved portions exceed available batch quantities');
    }
    batch.medium -= reservation.medium;
    batch.small -= reservation.small;
  }
  const field = size === 'M' ? 'medium' : 'small';
  return [...byId.values()]
    .filter(batch => batch[field] > 0)
    .sort(compareBatches)
    .map(batch => ({ batchId: batch.batchId, available: batch[field] }));
}
