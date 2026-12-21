import { isManualStockPayload } from './normalizedManualStock.js';
import { isReservedPantryLocationName } from './pantryLocationRename.js';

const keys = ['productId', 'locationId', 'stockUnit', 'packSize', 'packUnit', 'closed', 'opened',
  'openedRemaining', 'remainingEstimated', 'min', 'expiry'];
const productIdPattern = /^product-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

export function isExistingStockPayload(value) {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== keys.length ||
      !keys.every(key => Object.hasOwn(value, key))) return false;
  const { productId, ...stock } = value;
  return typeof productId === 'string' && productIdPattern.test(productId) &&
    stock.closed + stock.opened > 0 &&
    isManualStockPayload({ ...stock, name: 'Existing', ean: '', freezerLayoutId: null, freezerBoxId: null });
}

export function additionalPantryLocations(locations, stock, productId) {
  const occupied = new Set(stock.filter(item => item.productId === productId).map(item => item.locationId));
  return locations.filter(location => !isReservedPantryLocationName(location.canonicalName ?? location.name) &&
    !occupied.has(location.id));
}
