import { translateStockUnitGerman } from '../constants/stockUnitLabels.js';
import { requirePurchase } from './purchaseQuantities.js';

const units = ['packages', 'cans', 'jars', 'bags', 'pieces', 'cartons'];
const aliases = new Map(units.flatMap(unit => [[unit, unit], [translateStockUnitGerman(unit), unit]]));
for (const [label, unit] of [['paquetes','packages'],['latas','cans'],['tarros','jars'],['bolsas','bags'],
  ['unidades','pieces'],['cajas','cartons']]) aliases.set(label, unit);
const restockId = /^restock:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const object = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const positive = value => Number.isSafeInteger(value) && value > 0;
const text = value => typeof value === 'string' && value.trim() !== '';
const keysMatch = (value, keys) => object(value) && Object.keys(value).length === keys.length &&
  keys.every(key => Object.hasOwn(value, key));
const same = (left, right) => left === right || (object(left) && keysMatch(right, Object.keys(left)) &&
  Object.keys(left).every(key => left[key] === right[key]));

export const normalizedRestockUnit = value => aliases.get(value) ?? null;

export function isNormalizedRestockItem(item) {
  return typeof item?.id === 'string' && restockId.test(item.id) && item.done === false &&
    !item.auto && !item.checkedFor && !item.dismissalFor && !item.catalogProductId &&
    text(item.name) && text(item.stockId) && text(item.productId) && positive(item.qty) &&
    normalizedRestockUnit(item.unit) !== null;
}

export function normalizedRestockTarget(data, item) {
  if (data?.storageVersion !== 2 || !isNormalizedRestockItem(item)) return null;
  const stock = data.stock.find(row => row.id === item.stockId);
  const product = data.products.find(row => row.id === stock?.productId);
  if (!stock || product?.id !== item.productId || normalizedRestockUnit(item.unit) !== product.stockUnit) return null;
  return { stockId: stock.id, productId: product.id, locationId: stock.locationId, stockUnit: product.stockUnit };
}

export function normalizedRestockCheck(data, id) {
  return data.shopping.find(row => row.id === 'check:' + id) ?? null;
}

export function isNormalizedRestockMutation(payload) {
  if (!object(payload) || !isNormalizedRestockItem(payload.shopping) ||
    !(payload.expectedCheck === null || (object(payload.expectedCheck) &&
      payload.expectedCheck.id === 'check:' + payload.shopping.id &&
      payload.expectedCheck.checkedFor === payload.shopping.id))) return false;
  if (payload.mode === 'check') {
    return keysMatch(payload, ['mode', 'shopping', 'expectedCheck', 'checked']) &&
      typeof payload.checked === 'boolean' && (payload.checked || payload.expectedCheck !== null);
  }
  return payload.mode === 'purchase' && keysMatch(payload, ['mode', 'shopping', 'expectedCheck', 'target', 'packages']) &&
    keysMatch(payload.target, ['stockId', 'productId', 'locationId', 'stockUnit']) &&
    payload.target.stockId === payload.shopping.stockId && payload.target.productId === payload.shopping.productId &&
    text(payload.target.locationId) && payload.target.stockUnit === normalizedRestockUnit(payload.shopping.unit) &&
    positive(payload.packages);
}

export function prepareNormalizedRestockMutation(data, draft) {
  const item = data.shopping.find(row => row.id === draft.shopping?.id);
  requirePurchase(isNormalizedRestockMutation(draft) && same(item, draft.shopping) &&
    same(normalizedRestockCheck(data, item.id), draft.expectedCheck), 'shopping-changed');
  const currentTarget = normalizedRestockTarget(data, item);
  requirePurchase(currentTarget && (draft.mode === 'check' || same(currentTarget, draft.target)), 'stock-target-conflict');
  return structuredClone(draft);
}

export function normalizedRestockPurchaseRemaining(shopping, packages) {
  requirePurchase(isNormalizedRestockItem(shopping) && positive(packages), 'invalid-quantity');
  return Math.max(0, shopping.qty - packages);
}
