import { validRecipeSpoonGrams } from './recipeSpoonGrams.js';
import { validPreparedYield } from './preparedYield.js';
import { isFreezerBoxId } from './stockFreezerPlacement.js';
import { createPurchaseHeader } from './purchaseHeader.js';
import { normalizeRetailerName } from './retailerAliases.js';
import { getStorageLocationLabel } from './storageLocations.js';
import { getAvailableQuantity } from './stockPackageRules.js';
import { translateStockUnitGerman } from '../constants/stockUnitLabels.js';

// The normalized wire format is independent of the legacy household object.
// In particular, kind "cat" was a physical location and must not be accepted
// as a product classification.
export const NORMALIZED_STORAGE_VERSION = 2;
export const NORMALIZED_KINDS = Object.freeze({
  locations: 'location', categories: 'category', products: 'product', stock: 'stock',
  freezerMeals: 'meal', freezerLog: 'log', shopping: 'shopping', plan: 'plan',
  retailers: 'retailer', purchases: 'purchase', cooks: 'cook', freezerLayouts: 'freezer_layout', kitchenLayouts: 'kitchen_layout'
});
export const NORMALIZED_KEY_BY_KIND = Object.freeze(Object.fromEntries(
  Object.entries(NORMALIZED_KINDS).map(([key, kind]) => [kind, key])
));

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const identifier = value => typeof value === 'string' && value.trim().length > 0;
const absent = value => value === undefined || value === null || value === '';
const count = value => Number.isSafeInteger(value) && value >= 0;
const quantity = value => Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const typedId = (id, prefix) => typeof id === 'string' && new RegExp('^' + prefix + '-' + uuid + '$', 'u').test(id);

const stockUnits = new Set(['packages', 'cans', 'jars', 'bags', 'pieces', 'cartons']);
const packUnits = new Set(['g', 'ml', 'pieces']);
const usages = new Set(['ingredient', 'readyMeal', 'other']);

function requireValid(condition, reason) {
  if (!condition) throw new TypeError('Invalid normalized storage: ' + reason);
}

function onlyFields(record, fields) {
  return Object.keys(record).every(key => fields.includes(key));
}

function index(records) {
  return new Map(records.map(record => [record.id, record]));
}

function validOptionalLink(id, records) {
  return id === null || records.has(id);
}

function validateLocations(locations) {
  for (const location of locations.values()) {
    // The label resolver enforces the opaque identity, type and required parameters.
    getStorageLocationLabel(location);
    const fields = ['id', 'type', 'customName', ...(location.type === 'cabinet' ? ['number'] : [])];
    requireValid(onlyFields(location, fields), 'unknown location fields');
  }
}

function validateCategories(categories, locations) {
  for (const category of categories.values()) {
    requireValid(typedId(category.id, 'cat') && identifier(category.name) &&
      validOptionalLink(category.defaultLocationId, locations) &&
      onlyFields(category, ['id', 'name', 'defaultLocationId']), 'category');
  }
}

function validateRetailers(retailers) {
  const names = new Map();
  for (const retailer of retailers.values()) {
    requireValid(typedId(retailer.id, 'retailer') && identifier(retailer.name) &&
      Array.isArray(retailer.aliases) && retailer.aliases.every(identifier) &&
      onlyFields(retailer, ['id', 'name', 'aliases']), 'retailer');
    for (const name of [retailer.name, ...retailer.aliases]) {
      const normalized = normalizeRetailerName(name);
      requireValid(!names.has(normalized) || names.get(normalized) === retailer.id,
        'ambiguous retailer alias');
      names.set(normalized, retailer.id);
    }
  }
}

// Legacy staging snapshots may still contain unconverted purchases.
// Converted expense headers must satisfy the canonical monetary and retailer contract.
function validateExpenseHeaders(purchases, retailers) {
  for (const purchase of purchases) {
    if (!Object.hasOwn(purchase, 'totalCents') && !Object.hasOwn(purchase, 'retailerId') &&
        !Object.hasOwn(purchase, 'lines')) continue;
    requireValid(identifier(purchase.date) && typeof purchase.store === 'string' &&
      typeof purchase.description === 'string' && purchase.currency === 'EUR' &&
      count(purchase.totalCents) && Array.isArray(purchase.lines) &&
      validOptionalLink(purchase.retailerId, retailers), 'purchase header');
    if (purchase.lines.length > 0) {
      const canonical = createPurchaseHeader(purchase);
      requireValid(onlyFields(purchase, Object.keys(canonical)) &&
        Object.keys(canonical).every(key => Object.hasOwn(purchase, key)), 'purchase fields');
      for (const [i, line] of canonical.lines.entries()) {
        const original = purchase.lines[i];
        requireValid(onlyFields(original, Object.keys(line)) &&
          Object.keys(line).every(key => Object.hasOwn(original, key) && original[key] === line[key]),
        'noncanonical purchase line');
      }
      // Historical line identities and package metadata are snapshots.
      // Removing a stock placement must not invalidate purchase history.
      requireValid(purchase.retailerId === null ||
        retailers.get(purchase.retailerId)?.aliases.includes(purchase.store), 'purchase retailer alias');
    }
    if (purchase.lines.length === 0) {
      requireValid(onlyFields(purchase, ['id', 'date', 'store', 'description', 'currency',
        'totalCents', 'lines', 'retailerId', 'receiptFingerprint']) &&
        (!Object.hasOwn(purchase, 'receiptFingerprint') || identifier(purchase.receiptFingerprint)), 'expense header fields');
      const generic = !purchase.store.trim() || normalizeRetailerName(purchase.store) === 'andere';
      requireValid(generic ? purchase.retailerId === null :
        retailers.get(purchase.retailerId)?.aliases.includes(purchase.store), 'expense retailer alias');
    }
  }
}

function validateProducts(products, categories, locations) {
  const barcodes = new Set();
  for (const product of products.values()) {
    const knownSize = quantity(product.packSize) && product.packSize > 0 && packUnits.has(product.packUnit) &&
      (product.packUnit !== 'pieces' || Number.isSafeInteger(product.packSize));
    const unknownSize = product.packSize === null && product.packUnit === null;
    requireValid(typedId(product.id, 'product') && identifier(product.name) && typeof product.ean === 'string' &&
      validOptionalLink(product.categoryId, categories) && validOptionalLink(product.defaultLocationId, locations) &&
      (product.stockUnit === null || stockUnits.has(product.stockUnit)) && (knownSize || unknownSize) &&
      (product.usage === undefined || usages.has(product.usage)) &&
      (product.averageItemGrams === undefined || product.averageItemGrams === null ||
        (quantity(product.averageItemGrams) && product.averageItemGrams > 0)) &&
      validPreparedYield(product.preparedYield) && validRecipeSpoonGrams(product.recipeSpoonGrams) &&
      onlyFields(product, ['id', 'name', 'ean', 'categoryId', 'defaultLocationId', 'packSize', 'packUnit', 'stockUnit', 'usage', 'averageItemGrams', 'preparedYield', 'recipeSpoonGrams']), 'product');
    const barcode = product.ean.trim();
    requireValid(!barcode || !barcodes.has(barcode), 'duplicate product barcode');
    if (barcode) barcodes.add(barcode);
  }
}

function legacyPackageUnit(unit) {
  return unit === 'pieces' ? 'Stk' : unit;
}

function validateStock(stocks, products, locations) {
  for (const stock of stocks.values()) {
    const product = products.get(stock.productId);
    requireValid(product && stockUnits.has(product.stockUnit) && locations.has(stock.locationId) &&
      [stock.closed, stock.opened, stock.min].every(count) && count(stock.closed + stock.opened) &&
      (stock.remainingEstimated === undefined || typeof stock.remainingEstimated === 'boolean') &&
      (stock.expiry === undefined || stock.expiry === null || typeof stock.expiry === 'string') &&
      (stock.notes === undefined || stock.notes === null || typeof stock.notes === 'string') &&
      (stock.freezerBoxId === undefined || stock.freezerBoxId === '' || isFreezerBoxId(stock.freezerBoxId)) &&
      onlyFields(stock, ['id', 'productId', 'locationId', 'closed', 'opened', 'openedRemaining',
        'remainingEstimated', 'min', 'expiry', 'notes', 'freezerBoxId']), 'stock');
    const remainder = stock.openedRemaining;
    requireValid(remainder === null || (quantity(remainder) && product.packSize !== null &&
      remainder <= stock.opened * product.packSize && (product.packUnit !== 'pieces' || count(remainder))), 'opened amount');
    requireValid(stock.remainingEstimated !== true || remainder !== null, 'estimated amount missing');
    requireValid(getAvailableQuantity({
      ...stock, packSize: product.packSize, packUnit: legacyPackageUnit(product.packUnit)
    }).status !== 'invalid', 'physical stock quantity');
  }
}

function validateProductReference(record, products, stocks, { recipe = false } = {}) {
  requireValid(isRecord(record), 'product reference');
  const product = absent(record.productId) ? null : products.get(record.productId);
  const stock = absent(record.stockId) ? null : stocks.get(record.stockId);
  requireValid(absent(record.productId) || product, 'unknown product reference');
  // A recipe's persisted product identity survives a removed stock placement.
  // Active shopping decisions still refer to the exact stock row.
  requireValid(absent(record.stockId) || stock || (recipe && product && identifier(record.stockId)), 'unknown stock reference');
  requireValid(!stock || stock.productId === product?.id, 'conflicting stock/product reference');
  if (recipe) {
    requireValid(absent(record.catalogProductId), 'legacy catalog reference');
    requireValid(absent(record.productEan) || typeof record.productEan === 'string', 'recipe barcode');
    requireValid(!product?.ean || absent(record.productEan) || product.ean === record.productEan, 'conflicting recipe barcode');
  }
}

function validateLiveReferences(data, products, stocks, locations) {
  for (const meal of data.freezerMeals) {
    requireValid((meal.recipeToTry === undefined || typeof meal.recipeToTry === 'boolean') &&
      (meal.recipeFreezable === undefined || meal.recipeFreezable === null || typeof meal.recipeFreezable === 'boolean'), 'recipe labels');
    for (const field of ['ingredients', 'recipeIngredients']) {
      if (meal[field] === undefined || meal[field] === null) continue;
      requireValid(Array.isArray(meal[field]), 'ingredient list');
      for (const ingredient of meal[field]) {
        validateProductReference(ingredient, products, stocks, { recipe: true });
        if (field === 'recipeIngredients') requireValid(ingredient.ignoreCost === undefined ||
          typeof ingredient.ignoreCost === 'boolean', 'recipe ingredient cost exclusion');
      }
    }
  }
  for (const item of data.shopping) {
    if (item.done !== true) validateProductReference(item, products, stocks);
  }
  const meals = index(data.freezerMeals);
  for (const entry of [...data.cooks, ...data.plan.filter(item => item.done !== true)]) {
    requireValid(meals.has(entry.mealId), 'unknown planned meal');
  }
  for (const layout of data.kitchenLayouts) {
    requireValid(Array.isArray(layout.walls), 'kitchen walls');
    for (const wall of layout.walls) {
      requireValid(isRecord(wall) && Array.isArray(wall.furniture), 'kitchen furniture');
      for (const furniture of wall.furniture) {
        requireValid(isRecord(furniture) &&
          (furniture.locationId == null || locations.has(furniture.locationId)), 'unknown furniture location');
      }
    }
  }
}

function validateSnapshot(data) {
  requireValid(isRecord(data) && data.storageVersion === NORMALIZED_STORAGE_VERSION && identifier(data.householdId) &&
    onlyFields(data, ['storageVersion', 'householdId', ...Object.keys(NORMALIZED_KINDS)]), 'snapshot version or fields');
  const ids = new Set();
  for (const key of Object.keys(NORMALIZED_KINDS)) {
    requireValid(Array.isArray(data[key]), 'missing entity list');
    for (const record of data[key]) {
      requireValid(isRecord(record) && identifier(record.id) && !ids.has(record.id), 'duplicate or invalid identity');
      ids.add(record.id);
    }
  }
  const locations = index(data.locations);
  const categories = index(data.categories);
  const products = index(data.products);
  const stocks = index(data.stock);
  const retailers = index(data.retailers);
  validateRetailers(retailers);
  validateExpenseHeaders(data.purchases, retailers);
  validateLocations(locations);
  validateCategories(categories, locations);
  validateProducts(products, categories, locations);
  validateStock(stocks, products, locations);
  validateLiveReferences(data, products, stocks, locations);
}

// A complete, already household-scoped and version-verified row set is
// required. Rows loaded through a scoped SELECT need not repeat household_id;
// if supplied, it must agree. Never run this on a partial realtime page.
export function fromNormalizedRows(rows, householdId) {
  requireValid(Array.isArray(rows) && identifier(householdId), 'household rows');
  const data = { storageVersion: NORMALIZED_STORAGE_VERSION, householdId, ...Object.fromEntries(
    Object.keys(NORMALIZED_KINDS).map(key => [key, []])) };
  for (const row of rows) {
    requireValid(isRecord(row) && Object.hasOwn(NORMALIZED_KEY_BY_KIND, row.kind) &&
      isRecord(row.data) && row.id === row.data.id &&
      (!Object.hasOwn(row, 'household_id') || row.household_id === householdId), 'row identity, kind or household');
    data[NORMALIZED_KEY_BY_KIND[row.kind]].push(structuredClone(row.data));
  }
  validateSnapshot(data);
  return data;
}

// Canonical rows only. A resolved UI stock projection deliberately fails
// validation here. Existing row IDs are never synthesized or changed.
export function toNormalizedRows(data, householdId, client) {
  validateSnapshot(data);
  requireValid(householdId === data.householdId, 'household mismatch');
  return Object.entries(NORMALIZED_KINDS).flatMap(([key, kind]) => data[key].map(record => ({
    household_id: householdId, id: record.id, kind, data: structuredClone(record),
    ...(client === undefined ? {} : { client })
  })));
}

// Apply a complete change set to an isolated in-memory snapshot, validating
// the final references atomically. This is not a cloud transaction, a
// concurrency precondition or authorization for deletion.
export function applyNormalizedChanges(data, householdId, { upserts = [], deletedIds = [] } = {}) {
  requireValid(Array.isArray(upserts) && Array.isArray(deletedIds), 'changes');
  const current = index(toNormalizedRows(data, householdId));
  const removed = new Set(deletedIds);
  requireValid(removed.size === deletedIds.length && deletedIds.every(id => current.has(id)), 'deleted identities');
  const seen = new Set();
  for (const row of upserts) {
    requireValid(isRecord(row) && identifier(row.id) && !seen.has(row.id) && !removed.has(row.id) &&
      (!current.has(row.id) || current.get(row.id).kind === row.kind), 'changed identities');
    seen.add(row.id);
    current.set(row.id, row);
  }
  for (const id of removed) current.delete(id);
  return fromNormalizedRows([...current.values()], householdId);
}

// Display and calculation projections are derived, not persisted. Unit
// presentation is kept at this compatibility boundary until old recipe and
// inventory consumers operate directly on language-neutral quantities.
export function selectResolvedStock(data, { translateLocation, translateStockUnit = translateStockUnitGerman } = {}) {
  validateSnapshot(data);
  const products = index(data.products);
  const locations = index(data.locations);
  return data.stock.map(stock => {
    const product = products.get(stock.productId);
    return {
      ...stock, name: product.name, ean: product.ean, categoryId: product.categoryId,
      defaultLocationId: product.defaultLocationId, packSize: product.packSize,
      packUnit: legacyPackageUnit(product.packUnit), unit: translateStockUnit(product.stockUnit), stockUnit: product.stockUnit,
      ...(product.usage === undefined ? {} : { usage: product.usage }),
      location: getStorageLocationLabel(locations.get(stock.locationId), translateLocation)
    };
  });
}

export function selectNormalizedLocationOptions(data, translate) {
  return data.locations.map(location => ({ id: location.id, name: getStorageLocationLabel(location, translate) }));
}

export function selectNormalizedStockGroups(data, options = {}) {
  const stock = selectResolvedStock(data, options);
  const items = new Map(data.locations.map(location => [location.id, []]));
  for (const entry of stock) items.get(entry.locationId).push(entry);
  return data.locations.map(location => ({
    location: { ...location, name: getStorageLocationLabel(location, options.translateLocation) },
    items: items.get(location.id)
  }));
}

// A legacy reader must never silently discard the new master rows or parse
// v2 stock as a partly filled old stock row.
export function isNormalizedStorageRow(row) {
  return ['location', 'product', 'category', 'retailer'].includes(row?.kind) ||
    (row?.kind === 'stock' && isRecord(row.data) && Object.hasOwn(row.data, 'locationId') &&
      Object.hasOwn(row.data, 'productId') && !Object.hasOwn(row.data, 'name'));
}
