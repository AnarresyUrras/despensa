const fields = ['name', 'closed', 'opened', 'openedRemaining', 'remainingEstimated', 'min', 'expiry', 'notes'];
const expectedFields = [...fields, 'productId', 'locationId', 'freezerBoxId', 'packSize', 'packUnit', 'stockUnit'];
const count = n => Number.isSafeInteger(n) && n >= 0;
const bounded = n => Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER;
const record = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const exact = (x, keys) => record(x) && Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x, k));
const nonempty = x => typeof x === 'string' && x.trim().length > 0;
const stockUnits = new Set(['packages', 'cans', 'jars', 'bags', 'pieces', 'cartons']);

export function observeNormalizedStock(data, stock) {
  const product = data.products?.find(item => item.id === stock?.productId);
  if (!product || !stock) return null;
  return {
    name: product.name, productId: product.id, locationId: stock.locationId, freezerBoxId: stock.freezerBoxId || null,
    packSize: product.packSize, packUnit: product.packUnit, stockUnit: product.stockUnit,
    closed: stock.closed, opened: stock.opened, openedRemaining: stock.openedRemaining ?? null,
    remainingEstimated: stock.remainingEstimated === true, min: stock.min, expiry: stock.expiry ?? '', notes: stock.notes ?? ''
  };
}

function validEditableFields(value, packSize, packUnit) {
  return nonempty(value.name) && value.name.length <= 300 && value.name === value.name.trim() &&
    [value.closed, value.opened, value.min].every(count) && count(value.closed + value.opened) &&
    (packSize === null || bounded((value.closed + value.opened) * packSize)) &&
    (value.openedRemaining === null || (packSize !== null && value.opened > 0 && bounded(value.openedRemaining) &&
      value.openedRemaining <= value.opened * packSize && (packUnit !== 'pieces' || count(value.openedRemaining)))) &&
    typeof value.remainingEstimated === 'boolean' && (!value.remainingEstimated || value.openedRemaining !== null) &&
    typeof value.expiry === 'string' && (value.expiry === '' || /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u.test(value.expiry)) &&
    typeof value.notes === 'string' && value.notes.length <= 2000;
}

function validStockObservation(expected) {
  return exact(expected, expectedFields) && nonempty(expected.productId) && nonempty(expected.locationId) &&
      (expected.freezerBoxId === null || nonempty(expected.freezerBoxId)) && stockUnits.has(expected.stockUnit) &&
      ((expected.packSize === null && expected.packUnit === null) ||
        (bounded(expected.packSize) && expected.packSize > 0 && ['g', 'ml', 'pieces'].includes(expected.packUnit) &&
        (expected.packUnit !== 'pieces' || count(expected.packSize))));
}

export function isNormalizedStockDeletion(value) {
  return exact(value, ['stockId', 'expected']) && nonempty(value.stockId) &&
    validStockObservation(value.expected) && count(value.expected.closed) && count(value.expected.opened) &&
    count(value.expected.closed + value.expected.opened);
}

export function isNormalizedStockEdit(value) {
  if (!exact(value, ['stockId', 'mode', 'expected', 'changes']) || !nonempty(value.stockId)) return false;
  const { expected, changes, mode } = value;
  if (!validStockObservation(expected)) return false;
  // Do not impose new text limits on observed legacy notes/expiry. The server
  // checks that the observation matches the saved data before using it.
  if (mode === 'consumeOpened') return changes === null && count(expected.opened) && expected.opened > 0;
  return mode === 'edit' && exact(changes, fields) && validEditableFields(changes, expected.packSize, expected.packUnit);
}
