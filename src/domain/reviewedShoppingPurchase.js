import { getShoppingUnit, projectShoppingState, selectShoppingItems } from '../features/shopping/shoppingRequirements.js';
import { legacyLocationName, legacyLocationId } from './legacyLocationSelection.js';
import { purchaseAmount, purchasePackage, remainingPurchaseAmount, requirePurchase } from './purchaseQuantities.js';

const units = new Map([
  ['Packungen', 'packages'], ['Dosen', 'cans'], ['Gläser', 'jars'],
  ['Beutel', 'bags'], ['Stück', 'pieces'], ['Kartons', 'cartons']
]);
const physical = new Map([['g', 'g'], ['kg', 'kg'], ['ml', 'ml'], ['l', 'l'], ['Stk', 'pieces']]);
const amount = value => typeof value === 'string' && value.trim() !== '' ? Number(value.replace(',', '.')) : value;
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const text = value => typeof value === 'string' && value.trim().length > 0;
const whole = value => Number.isSafeInteger(value) && value >= 0;

export function shoppingPurchaseExpectation(item) {
  return { id: item.id, name: item.name, qty: amount(item.qty), unit: item.unit || null, done: item.done === true,
    ...(item.stockId ? { stockId: item.stockId } : {}), ...(item.auto ? { automatic: true } : {}) };
}
export function canReviewShoppingPurchase(item) {
  return !!item && typeof item.id === 'string' && !item.checkedFor && !item.dismissalFor &&
    !item.id.startsWith('bought:') && !item.id.startsWith('check:') && !item.id.startsWith('dismiss:') &&
    (!item.stockId || !item.done) &&
    (!item.auto || (!!item.stockId && item.id === 'auto:' + item.stockId));
}

export function shoppingStockSelection(stock, locations) {
  return {
    stockId: stock.id, name: stock.name, locationId: legacyLocationId(locations, stock.location),
    unit: stock.unit, packSize: stock.packSize ?? null, packUnit: stock.packUnit ?? null,
    expiry: stock.expiry || ''
  };
}

// A v1 adapter around the language-neutral fixed-package rules. The
// operation carries the reviewed target metadata, not client-written rows.
export function reviewedPurchaseRemaining(shopping, target, packages) {
  requirePurchase(whole(packages) && packages > 0, 'invalid-quantity');
  const product = { stockUnit: units.get(target.unit), packSize: target.packSize,
    packUnit: target.packUnit === 'Stk' ? 'pieces' : target.packUnit };
  const pack = purchasePackage(product);
  const requirement = physical.has(shopping.unit)
    ? { basis: 'physical', unit: physical.get(shopping.unit), quantity: shopping.qty }
    : { basis: 'stock', unit: shopping.unit ? units.get(shopping.unit) : product.stockUnit, quantity: shopping.qty };
  const need = purchaseAmount(requirement, product, pack).total;
  const acquired = purchaseAmount({ quantity: packages, basis: 'stock', unit: product.stockUnit }, product, pack).total;
  return remainingPurchaseAmount(Math.max(0, need - acquired), requirement, pack);
}

export function prepareReviewedStockCredit(data, draft) {
  const target = { stockId: draft.stockId ?? null, name: draft.name?.trim(), locationId: draft.locationId,
    unit: draft.unit, packSize: draft.packSize === '' ? null : amount(draft.packSize),
    packUnit: draft.packUnit || null, expiry: draft.expiry || '' };
  requirePurchase(text(target.name) && target.name.length <= 300 && units.has(target.unit), 'invalid-product');
  const location = legacyLocationName(data.categories, target.locationId);
  if (target.stockId) {
    const current = data.stock.find(stock => stock.id === target.stockId);
    requirePurchase(current && equal(shoppingStockSelection(current, data.categories), target), 'stock-target-conflict');
    requirePurchase(whole(current.closed) && whole(current.opened) && whole(current.closed + current.opened + amount(draft.packages)), 'stock-overflow');
  } else {
    requirePurchase(target.expiry === '' && !data.stock.some(stock => stock.location === location &&
      stock.name.trim().toLowerCase() === target.name.toLowerCase()), 'existing-stock-required');
  }
  const packages = amount(draft.packages);
  reviewedPurchaseRemaining({ qty: 1, unit: target.unit }, target, packages);
  return { target, packages };
}

export function prepareReviewedShoppingPurchase(data, draft) {
  // A calculated need is not a persisted list row. Resolve it from the
  // current confirmed stock and cooking plan, including dismissal decisions.
  const stored = data.shopping.find(entry => entry.id === draft.shopping.id);
  const item = draft.shopping.automatic
    ? selectShoppingItems(projectShoppingState(data)).find(entry => entry.id === draft.shopping.id)
    : stored && { ...stored, unit: getShoppingUnit(data, stored) };
  requirePurchase(!draft.shopping.automatic || item?.auto, 'shopping-changed');
  requirePurchase(canReviewShoppingPurchase(item) && equal(shoppingPurchaseExpectation(item), draft.shopping), 'shopping-changed');
  const { target, packages } = prepareReviewedStockCredit(data, draft);
  requirePurchase(!item.stockId || (target.stockId === item.stockId && draft.shopping.unit === target.unit &&
    (item.auto || !stored?.unit || stored.unit === target.unit)), 'stock-target-conflict');
  reviewedPurchaseRemaining(draft.shopping, target, packages);
  return { shopping: { ...draft.shopping }, target, packages };
}

export function applyReviewedShoppingPurchase(data, payload, operationId) {
  const logId = 'workflow:' + operationId + ':1';
  if (data.freezerLog.some(log => log.id === logId)) return;
  const reviewed = prepareReviewedShoppingPurchase(data, { ...payload.target, shopping: payload.shopping, packages: payload.packages });
  const remaining = reviewedPurchaseRemaining(reviewed.shopping, reviewed.target, reviewed.packages);
  const { target, packages } = reviewed;
  const location = legacyLocationName(data.categories, target.locationId);
  let stock = data.stock.find(entry => entry.id === target.stockId);
  if (!stock) {
    stock = { id: 'reviewed-stock:' + operationId, name: target.name, location, unit: target.unit,
      packSize: target.packSize, packUnit: target.packUnit, closed: 0, opened: 0, openedRemaining: null,
      remainingEstimated: false, min: 0, expiry: '', notes: '', ean: '' };
    data.stock.push(stock);
  }
  stock.closed += packages;
  data.shopping = data.shopping.filter(entry => entry.id !== 'check:' + reviewed.shopping.id &&
    (entry.id !== reviewed.shopping.id || (reviewed.shopping.automatic ? entry.done === true : remaining > 0)));
  const item = data.shopping.find(entry => entry.id === reviewed.shopping.id);
  if (item && !reviewed.shopping.automatic) { item.qty = remaining; item.done = false; }
  data.freezerLog.push({ id: logId, ts: new Date().toISOString(), scope: 'stock', type: 'in', qty: packages,
    count: 1, name: stock.name, unit: stock.unit, location, note: 'Eingekauft (Einkaufsliste)', stockId: stock.id });
}
