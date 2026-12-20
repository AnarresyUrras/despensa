import { planLegacyRetailers } from './storage-migration-retailers.mjs';
import { convertLegacyExpense } from './storage-migration-expenses.mjs';
import { readMealLocations } from '../src/features/freezer/mealLocationRules.js';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { fromNormalizedRows } from '../src/domain/normalizedHousehold.js';
import { getAvailableQuantity } from '../src/domain/stockPackageRules.js';
import { inspectStorageMigration, parsePreflightExport } from './storage-migration-preflight.mjs';

const absent = value => value === undefined || value === null || value === '';
const byId = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const stockMasterFields = ['name', 'ean', 'location', 'unit', 'packSize', 'packUnit'];
const stockFields = new Set([
  'id', 'productId', 'locationId', ...stockMasterFields, 'closed', 'opened',
  'openedRemaining', 'remainingEstimated', 'min', 'expiry', 'notes', 'freezerBoxId'
]);

function numeric(value) {
  if (typeof value === 'string' && /^[+-]?\d+(?:[.,]\d+)?$/u.test(value.trim())) {
    value = Number(value.trim().replace(',', '.'));
  }
  return typeof value === 'number' && Number.isFinite(value) &&
    value >= 0 && value <= Number.MAX_SAFE_INTEGER ? value : null;
}

// Match the existing physical availability contract, including its canonical
// unit for openedRemaining even if the original package size used kg or l.
function normalizedStock(data, binding, product) {
  if (Object.keys(data).some(key => !stockFields.has(key))) return null;
  const closed = numeric(data.closed);
  const opened = numeric(data.opened);
  const min = data.min === undefined ? 0 : numeric(data.min);
  const openedRemaining = absent(data.openedRemaining) ? null : numeric(data.openedRemaining);
  const capacity = product.packSize === null ? null : product.packSize * opened;
  if (![closed, opened, min].every(value => Number.isSafeInteger(value)) ||
      !Number.isSafeInteger(closed + opened) ||
      (!absent(data.openedRemaining) && openedRemaining === null) ||
      (openedRemaining !== null && (capacity === null || openedRemaining > capacity ||
        (product.packUnit === 'pieces' && !Number.isSafeInteger(openedRemaining)))) ||
      (data.remainingEstimated !== undefined && typeof data.remainingEstimated !== 'boolean') ||
      (data.remainingEstimated === true && openedRemaining === null)) {
    return null;
  }
  const normalized = { ...data, ...binding, closed, opened, min, openedRemaining };
  for (const key of stockMasterFields) delete normalized[key];

  const originalQuantity = getAvailableQuantity(data);
  const newQuantity = getAvailableQuantity({
    ...normalized, packSize: product.packSize, packUnit: product.packUnit === 'pieces' ? 'Stk' : product.packUnit
  });
  if (originalQuantity.status === 'invalid' ||
      originalQuantity.status !== newQuantity.status ||
      originalQuantity.unit !== newQuantity.unit ||
      originalQuantity.estimated !== newQuantity.estimated) return null;
  const physical = ['g', 'ml'].includes(originalQuantity.unit);
  const sameQuantity = originalQuantity.quantity === newQuantity.quantity ||
    (physical && typeof originalQuantity.quantity === 'number' &&
      typeof newQuantity.quantity === 'number' &&
      Math.abs(originalQuantity.quantity - newQuantity.quantity) <= 0.01);
  if (!sameQuantity) return null;
  return normalized;
}

function containsRetiredReference(value, retiredIds) {
  if (typeof value === 'string') return retiredIds.has(value);
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, nested]) =>
    retiredIds.has(key) || containsRetiredReference(nested, retiredIds));
}

// These records are historical snapshots, not live master data references.
// Their old IDs and labels are interpreted using the retained mapping.
function isHistorical(row) {
  return ['log', 'purchase'].includes(row.kind) ||
    ((row.kind === 'shopping' || row.kind === 'plan') && row.data.done === true);
}

function bindProduct(record, stockProducts, catalogProducts, recipe = false) {
  const stock = stockProducts.get(record.stockId);
  const catalogKey = recipe ? 'catalogProductId' : 'productId';
  const catalogRef = record[catalogKey];
  const catalog = absent(catalogRef) ? undefined : catalogProducts.get(catalogRef);
  if (!absent(catalogRef) && !catalog) return null;
  if (stock && catalog && stock !== catalog) return null;
  const productId = stock ?? catalog;
  if (recipe && !absent(record.productId) && record.productId !== productId) return null;
  if (!productId) return { ...record };
  const result = { ...record, productId };
  if (recipe) delete result.catalogProductId;
  return result;
}

// Full source rows only. A v3 projected preflight intentionally omits
// quantities and all kinds of dependent payloads. Nothing here writes a DB.
export async function planStorageTransformation(input, { expenseCurrency, persistExpenses = false } = {}) {
  if (!input || input.schemaVersion !== 4 || !Array.isArray(input.rows) ||
      input.rows.some(row => row?.household_id !== input.householdId)) {
    throw new TypeError('Expected a complete household-scoped version-4 export');
  }
  const source = structuredClone(input);
  source.rows.sort(byId);
  const { snapshot, plan, report } = await inspectStorageMigration({ ...source, schemaVersion: 3 });
  const blocked = issues => ({ status: 'review-required', safeToApply: false, report, issues });
  if (report.planStatus !== 'no-data-conflicts-detected') return blocked([]);

  const stockBindings = new Map(plan.stockBindings.map(binding => [binding.id, binding]));
  const stockProducts = new Map(plan.stockBindings.map(binding => [binding.id, binding.productId]));
  const catalogProducts = new Map(plan.catalogBindings.map(binding => [binding.id, binding.productId]));
  const products = new Map(plan.products.map(product => [product.id, product]));
  const legacyLocations = new Map(plan.locationMappings.map(mapping => [mapping.legacyId, mapping.locationId]));
  const issues = [];
  const rows = [];
  const changes = { insertIds: [], updateIds: [], deleteIds: [] };
  const retiredCatalogRows = [];
  const expenseHeaders = [];
  const discardedSeeds = new Set(plan.discardedCatalogIds);
  const retiredIds = new Set([...legacyLocations.keys(), ...snapshot.catalog.map(record => record.id)]);

  for (const original of source.rows) {
    if (original.kind === 'cat' || original.kind === 'catalog') {
      changes.deleteIds.push(original.id);
      if (original.kind === 'catalog' && !discardedSeeds.has(original.id)) retiredCatalogRows.push(original);
      // The old cat schema only defined id/name. Do not lose unexpected data.
      if (original.kind === 'cat' && Object.keys(original.data).some(key => !['id', 'name'].includes(key))) {
        issues.push({ kind: original.kind, id: original.id, reason: 'unknown-location-fields' });
      }
      continue;
    }
    let data = original.data;
    const issue = reason => issues.push({ kind: original.kind, id: original.id, reason });
    if (original.kind === 'purchase' && expenseCurrency !== undefined) {
      try {
        expenseHeaders.push(convertLegacyExpense(data, expenseCurrency));
      } catch {
        issue('unsupported-legacy-expense');
      }
    }
    if (original.kind === 'stock') {
      const binding = stockBindings.get(original.id);
      data = normalizedStock(data, binding, products.get(binding.productId));
      if (!data) {
        issue('invalid-or-unrecognized-stock-data');
        continue;
      }
    } else if (original.kind === 'kitchen_layout') {
      const walls = data.walls.map(wall => ({
        ...wall, furniture: wall.furniture.map(furniture => {
          if (furniture.locationId == null) return furniture;
          const locationId = legacyLocations.get(furniture.locationId) ?? furniture.locationId;
          return { ...furniture, locationId };
        })
      }));
      data = { ...data, walls };
    } else if (original.kind === 'meal') {
      try {
        const allocations = readMealLocations(data);
        const compartments = new Set(source.rows
          .filter(row => row.kind === 'freezer_layout')
          .flatMap(row => (row.data.compartments ?? []).map(box => box.id)));
        if (allocations.some(entry => entry.box.startsWith('freezer-box:') &&
            !compartments.has(entry.box))) {
          issue('unknown-freezer-compartment');
        }
      } catch {
        issue('invalid-meal-portions');
      }
      data = { ...data };
      for (const field of ['ingredients', 'recipeIngredients']) {
        if (!Array.isArray(data[field])) continue;
        data[field] = data[field].map(ingredient => {
          const bound = bindProduct(ingredient, stockProducts, catalogProducts, true);
          if (!bound) issue('unmapped-product-reference');
          return bound ?? ingredient;
        });
      }
    } else if (original.kind === 'shopping' && !isHistorical(original)) {
      // Preserve the old shopping requirement and decision contract. Only
      // explicit product/stock references are enriched; name-only items
      // and the physical-vs-count unit decision still need purchase review.
      const bound = bindProduct(data, stockProducts, catalogProducts);
      if (!bound) issue('unmapped-product-reference');
      else data = bound;
    }

    if (!isHistorical(original) && containsRetiredReference(data, retiredIds)) {
      issue('unmapped-live-reference');
    }
    if (!isDeepStrictEqual(data, original.data)) changes.updateIds.push(original.id);
    rows.push({ ...original, data });
  }

  if (issues.length) return blocked(issues);
  for (const [kind, records] of [['location', plan.locations], ['product', plan.products]]) {
    for (const data of records) {
      rows.push({ household_id: source.householdId, kind, id: data.id, data });
      changes.insertIds.push(data.id);
    }
  }
  // Build retailer proposals before optionally incorporating them into
  // the target snapshot. The planner never authorizes database writes.
  let retailerPlan;
  try {
    retailerPlan = await planLegacyRetailers(expenseHeaders, [
      ...source.rows.map(row => row.id), ...rows.map(row => row.id)
    ]);
  } catch {
    return blocked([{ kind: 'household', id: source.householdId, reason: 'invalid-retailer-migration' }]);
  }
  // Opt in to converted purchase rows only for the explicit cutover plan.
  if (persistExpenses) {
    if (expenseCurrency !== 'EUR') {
      return blocked([{ kind: 'household', id: source.householdId, reason: 'unsupported-expense-currency' }]);
    }
    const headers = new Map(retailerPlan.expenseHeaders.map(header => [header.id, header]));
    for (const record of rows) {
      if (record.kind !== 'purchase') continue;
      if (!headers.has(record.id)) {
        return blocked([{ kind: 'purchase', id: record.id, reason: 'missing-expense-header' }]);
      }
      record.data = headers.get(record.id);
      if (!changes.updateIds.includes(record.id)) changes.updateIds.push(record.id);
    }
    for (const data of retailerPlan.retailers) {
      rows.push({ household_id: source.householdId, kind: 'retailer', id: data.id, data });
      changes.insertIds.push(data.id);
    }
  }
  const consumptionRuleUpdates = source.consumptionRules.map(rule => ({
    stockId: rule.stockId, fromStockUnit: rule.stockUnit,
    toStockUnit: products.get(stockProducts.get(rule.stockId)).stockUnit
  })).sort((a, b) => byId({ id: a.stockId }, { id: b.stockId }));

  // Verify that the exact proposed rows can be read by the new runtime
  // contract. No database or live client is changed here.
  try {
    fromNormalizedRows(rows, source.householdId);
  } catch {
    return blocked([{ kind: 'household', id: source.householdId, reason: 'invalid-normalized-snapshot' }]);
  }

  return {
    status: 'planned', safeToApply: false, report,
    rows: rows.sort(byId),
    mappings: { locations: plan.locationMappings, catalog: plan.catalogBindings, stock: plan.stockBindings },
    changes: Object.fromEntries(Object.entries(changes).map(([key, ids]) => [key, ids.sort()])),
    consumptionRuleUpdates, retiredCatalogRows, expenseHeaders,
    retailerPlan,
    discardedSeedIds: [...discardedSeeds].sort()
  };
}

// The complete proposal contains private household contents. The CLI only
// prints aggregate diagnostics; do not save or share a full plan by default.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new TypeError('Expected one export path');
    const result = await planStorageTransformation(parsePreflightExport(await readFile(process.argv[2], 'utf8')));
    const reasons = {};
    for (const issue of result.issues ?? []) reasons[issue.reason] = (reasons[issue.reason] ?? 0) + 1;
    const counts = result.changes ? {
      inserts: result.changes.insertIds.length, updates: result.changes.updateIds.length,
      retirements: result.changes.deleteIds.length, petRuleUnitUpdates: result.consumptionRuleUpdates.length,
      retainedCatalogSnapshots: result.retiredCatalogRows.length, discardedSeeds: result.discardedSeedIds.length
    } : null;
    console.log(JSON.stringify({ status: result.status, safeToApply: false, preflight: result.report, counts, reasons }, null, 2));
    if (result.status !== 'planned') process.exitCode = 2;
  } catch {
    console.error('Transformation could not read or validate the complete household export.');
    process.exitCode = 1;
  }
}
