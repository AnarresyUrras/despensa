const stockUnits = new Set(['packages', 'cans', 'jars', 'bags', 'pieces', 'cartons']);
const packUnits = new Set(['g', 'ml', 'pieces']);
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export const isNormalizedLocationId = value => typeof value === 'string' && new RegExp(`^loc-${uuid}$`, 'u').test(value);
export const MANUAL_STOCK_KEYS = Object.freeze([
  'name', 'ean', 'locationId', 'freezerLayoutId', 'freezerBoxId', 'stockUnit',
  'packSize', 'packUnit', 'closed', 'opened', 'openedRemaining', 'remainingEstimated', 'min', 'expiry'
]);
const count = n => Number.isSafeInteger(n) && n >= 0;
const bounded = n => Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER;
const isText = (value, max) => typeof value === 'string' && value.length <= max;

export function isManualStockPayload(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== MANUAL_STOCK_KEYS.length ||
      !MANUAL_STOCK_KEYS.every(key => Object.hasOwn(value, key))) return false;
  const hasBox = value.locationId === null && typeof value.freezerLayoutId === 'string' &&
    /^freezer-layout:.+$/u.test(value.freezerLayoutId) && typeof value.freezerBoxId === 'string' && /^freezer-box:.+$/u.test(value.freezerBoxId);
  const local = isNormalizedLocationId(value.locationId) && value.freezerLayoutId === null && value.freezerBoxId === null;
  const known = bounded(value.packSize) && value.packSize > 0 && packUnits.has(value.packUnit) &&
    (value.packUnit !== 'pieces' || count(value.packSize));
  const unknown = value.packSize === null && value.packUnit === null;
  const remaining = value.openedRemaining === null ||
    (known && bounded(value.openedRemaining) && value.opened > 0 && value.openedRemaining <= value.opened * value.packSize &&
     (value.packUnit !== 'pieces' || count(value.openedRemaining)));
  return (hasBox || local) && isText(value.name, 300) && value.name.trim().length > 0 &&
    isText(value.ean, 64) && stockUnits.has(value.stockUnit) && (known || unknown) &&
    [value.closed, value.opened, value.min].every(count) && count(value.closed + value.opened) &&
    (!known || bounded((value.closed + value.opened) * value.packSize)) &&
    remaining && typeof value.remainingEstimated === 'boolean' &&
    (!value.remainingEstimated || value.openedRemaining !== null) && isText(value.expiry, 10) &&
    (value.expiry === '' || /^\d{4}-\d{2}-\d{2}$/u.test(value.expiry));
}
