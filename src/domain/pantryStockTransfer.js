import { isNormalizedStockDeletion, observeNormalizedStock } from './normalizedStockEdit.js';

const count = n => Number.isSafeInteger(n) && n >= 0;
const bounded = n => Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER;
const object = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys) => object(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const locationId = value => typeof value === 'string' && /^loc-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(value);

export function isPantryTransferLocation(location) {
  return location && locationId(location.id) && location.customName?.trim().toLowerCase() !== 'gefrierschrank';
}

function validRemainder(expected) {
  return (expected.openedRemaining === null || (expected.opened > 0 && expected.packSize !== null &&
    bounded(expected.openedRemaining) && expected.openedRemaining <= expected.opened * expected.packSize &&
    (expected.packUnit !== 'pieces' || count(expected.openedRemaining)))) &&
    typeof expected.remainingEstimated === 'boolean' && (!expected.remainingEstimated || expected.openedRemaining !== null) &&
    count(expected.min);
}

// A transfer never estimates the contents of individual opened containers.
// Splitting a known pooled remainder requires a separately entered amount.
export function isPantryStockTransfer(payload) {
  if (!exact(payload, ['stockId', 'expected', 'locationId', 'destination', 'closed', 'opened', 'openedRemaining']) ||
      !isNormalizedStockDeletion({ stockId: payload.stockId, expected: payload.expected }) ||
      !locationId(payload.locationId) || payload.expected.locationId === payload.locationId || payload.expected.freezerBoxId !== null ||
      !validRemainder(payload.expected)) return false;
  const { expected: source, destination, closed, opened, openedRemaining } = payload;
  if (![closed, opened].every(count) || closed > source.closed || opened > source.opened || closed + opened === 0) return false;
  if (opened === 0 || source.openedRemaining === null) {
    if (openedRemaining !== null) return false;
  } else if (opened === source.opened) {
    if (openedRemaining !== source.openedRemaining) return false;
  } else if (!bounded(openedRemaining) || openedRemaining > source.openedRemaining ||
      openedRemaining > opened * source.packSize || source.openedRemaining - openedRemaining > (source.opened - opened) * source.packSize ||
      (source.packUnit === 'pieces' && !count(openedRemaining))) return false;
  if (destination === null) return true;
  if (!exact(destination, ['stockId', 'expected']) || destination.stockId === payload.stockId ||
      !isNormalizedStockDeletion(destination) || !validRemainder(destination.expected)) return false;
  const target = destination.expected;
  if (target.productId !== source.productId || target.locationId !== payload.locationId || target.freezerBoxId !== null ||
      target.packSize !== source.packSize || target.packUnit !== source.packUnit || target.stockUnit !== source.stockUnit ||
      target.expiry !== source.expiry || target.notes !== source.notes ||
      (closed === source.closed && opened === source.opened && source.min > 0) ||
      !count(target.closed + closed + target.opened + opened) ||
      (target.packSize !== null && !bounded((target.closed + closed + target.opened + opened) * target.packSize))) return false;
  // Do not wipe a known remainder by mixing it with unknown content.
  if (target.opened > 0 && opened > 0 && (target.openedRemaining === null) !== (openedRemaining === null)) return false;
  return true;
}

export function observePantryTransfer(data, stockId) {
  const stock = data.stock.find(row => row.id === stockId);
  const location = stock && data.locations.find(row => row.id === stock.locationId);
  const expected = observeNormalizedStock(data, stock);
  if (!expected || expected.freezerBoxId !== null || !isPantryTransferLocation(location) ||
      !count(expected.closed + expected.opened) || expected.closed + expected.opened === 0) return null;
  return {
    stockId, expected,
    locations: data.locations.filter(row => row.id !== expected.locationId && isPantryTransferLocation(row)).map(row => {
      const matches = data.stock.filter(item => item.productId === expected.productId && item.locationId === row.id);
      if (matches.length > 1) return null;
      const destination = matches.length ? { stockId: matches[0].id, expected: observeNormalizedStock(data, matches[0]) } : null;
      return { locationId: row.id, destination };
    }).filter(Boolean)
  };
}

export function pantryTransferReceiptRecords(payload, operationId) {
  const all = payload.closed === payload.expected.closed && payload.opened === payload.expected.opened;
  const destinationStockId = payload.destination?.stockId ?? (all ? payload.stockId : 'stock-' + operationId);
  const records = new Map([[payload.stockId, 'stock'], [destinationStockId, 'stock'], ['op:' + operationId, 'log']]);
  return { destinationStockId, sourceDeleted: all && payload.destination !== null, records };
}
