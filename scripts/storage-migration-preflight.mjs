import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { planProductNormalization } from '../src/domain/productNormalization.js';

// This is the legacy export contract, not the current client initializer.
// Do not use fromRows/normalize: those may fabricate IDs or default locations.
export const migrationRowKinds = Object.freeze({
  stock: 'stock', meal: 'freezerMeals', log: 'freezerLog', catalog: 'catalog',
  shopping: 'shopping', plan: 'plan', purchase: 'purchases', cook: 'cooks',
  cat: 'categories', freezer_layout: 'freezerLayouts', kitchen_layout: 'kitchenLayouts'
});

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const identifier = value => typeof value === 'string' && value.trim().length > 0;
const isCount = value => Number.isSafeInteger(value) && value >= 0;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export function parsePreflightExport(text) {
  const result = JSON.parse(text.replace(/^\uFEFF/u, ''));
  if (!Array.isArray(result) || result.length !== 1 || !isRecord(result[0]) ||
      !Object.hasOwn(result[0], 'preflight_input')) {
    throw new TypeError('Expected one SQL Editor result row');
  }
  const cell = result[0].preflight_input;
  return typeof cell === 'string' ? JSON.parse(cell) : cell;
}

function readSnapshot(input) {
  if (!isRecord(input) || input.schemaVersion !== 3 ||
      typeof input.householdId !== 'string' || !uuid.test(input.householdId) ||
      !Array.isArray(input.rows) || input.rowCount !== input.rows.length ||
      !Array.isArray(input.catalogReferenceIds) || !Array.isArray(input.consumptionRules) || !isCount(input.restockEpisodeCount) ||
      !isCount(input.inventoryOperationCount) || typeof input.archivePending !== 'boolean') {
    throw new TypeError('Invalid or incomplete preflight export');
  }
  const snapshot = Object.fromEntries(Object.values(migrationRowKinds).map(key => [key, []]));
  const ids = new Set();
  for (const row of input.rows) {
    if (!isRecord(row) || !Object.hasOwn(migrationRowKinds, row.kind) ||
        !identifier(row.id) || !isRecord(row.data) || row.data.id !== row.id || ids.has(row.id)) {
      throw new TypeError('Invalid legacy row identity or kind');
    }
    ids.add(row.id);
    snapshot[migrationRowKinds[row.kind]].push(row.data);
  }
  return snapshot;
}

function groupIssues(issues) {
  const groups = new Map();
  for (const { kind, field, reason } of issues) {
    const key = JSON.stringify([kind, field, reason]);
    if (!groups.has(key)) groups.set(key, { kind, field, reason, count: 0 });
    groups.get(key).count++;
  }
  return [...groups.values()].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

function countReference(summary, index, value) {
  if (value === undefined || value === null || value === '') return;
  if (identifier(value) && index.has(value)) summary.linked++;
  else summary.missing++;
}

function referenceReport(snapshot, plan) {
  const stock = new Map(snapshot.stock.map(item => [item.id, item]));
  const catalog = new Map(snapshot.catalog.map(item => [item.id, item]));
  const meals = new Set(snapshot.freezerMeals.map(item => item.id));
  const stockProducts = new Map(plan.stockBindings.map(item => [item.id, item.productId]));
  const catalogProducts = new Map(plan.catalogBindings.map(item => [item.id, item.productId]));
  const summary = {
    recipeStock: { linked: 0, missing: 0 },
    recipeCatalog: { linked: 0, missing: 0 },
    shoppingStock: { linked: 0, missing: 0 },
    completedShoppingStock: { linked: 0, missing: 0 },
    purchaseCatalog: { linked: 0, missing: 0 },
    cookingMeal: { linked: 0, missing: 0 },
    plannedMeal: { linked: 0, missing: 0 },
    completedPlannedMeal: { linked: 0, missing: 0 },
    recipeProductConflict: 0,
    recipeBarcodeConflict: 0,
    invalidIngredientLists: 0
  };
  for (const meal of snapshot.freezerMeals) {
    for (const list of [meal.ingredients, meal.recipeIngredients]) {
      if (list === null || list === undefined) continue;
      if (!Array.isArray(list)) {
        summary.invalidIngredientLists++;
        continue;
      }
      for (const ingredient of list) {
        if (!isRecord(ingredient)) {
          summary.invalidIngredientLists++;
          continue;
        }
        countReference(summary.recipeStock, stockProducts, ingredient.stockId);
        countReference(summary.recipeCatalog, catalogProducts, ingredient.catalogProductId);
        const stockProduct = stockProducts.get(ingredient.stockId);
        const catalogProduct = catalogProducts.get(ingredient.catalogProductId);
        if (stockProduct && catalogProduct && stockProduct !== catalogProduct) summary.recipeProductConflict++;
        const barcodes = [stock.get(ingredient.stockId)?.ean, catalog.get(ingredient.catalogProductId)?.ean];
        if (identifier(ingredient.productEan) &&
            barcodes.some(barcode => identifier(barcode) && barcode !== ingredient.productEan)) {
          summary.recipeBarcodeConflict++;
        }
      }
    }
  }
  for (const item of snapshot.shopping) {
    countReference(item.done === true ? summary.completedShoppingStock : summary.shoppingStock, stockProducts, item.stockId);
  }
  for (const item of snapshot.purchases) countReference(summary.purchaseCatalog, catalogProducts, item.productId);
  // A meal ID is required for every scheduled cooking or withdrawal record,
  // unlike the optional references on an unmatched recipe ingredient.
  function countScheduledMeal(bucket, mealId) {
    if (identifier(mealId) && meals.has(mealId)) bucket.linked++;
    else bucket.missing++;
  }
  for (const item of snapshot.cooks) countScheduledMeal(summary.cookingMeal, item.mealId);
  for (const item of snapshot.plan) {
    countScheduledMeal(item.done === true ? summary.completedPlannedMeal : summary.plannedMeal, item.mealId);
  }
  return summary;
}

export async function inspectStorageMigration(input) {
  const snapshot = readSnapshot(input);
  const plan = await planProductNormalization(snapshot, { catalogReferenceIds: input.catalogReferenceIds });
  const references = referenceReport(snapshot, plan);
  const stock = new Map(snapshot.stock.map(record => [record.id, record]));
  const ruleIds = new Set();
  let missingConsumptionStock = 0;
  let consumptionUnitConflicts = 0;
  for (const rule of input.consumptionRules) {
    if (!isRecord(rule) || !identifier(rule.stockId) || !identifier(rule.stockUnit) || ruleIds.has(rule.stockId)) {
      throw new TypeError('Invalid consumption rule export');
    }
    ruleIds.add(rule.stockId);
    const record = stock.get(rule.stockId);
    if (!record) missingConsumptionStock++;
    else if (record.unit !== rule.stockUnit) consumptionUnitConflicts++;
  }
  const emptySnapshot = input.rows.length === 0;
  const needsReview = plan.unresolved.length > 0 || emptySnapshot || input.archivePending ||
    missingConsumptionStock > 0 || consumptionUnitConflicts > 0 ||
    references.recipeStock.missing > 0 || references.recipeCatalog.missing > 0 ||
    references.shoppingStock.missing > 0 || references.recipeProductConflict > 0 ||
    references.recipeBarcodeConflict > 0 || references.invalidIngredientLists > 0 ||
    references.cookingMeal.missing > 0 || references.plannedMeal.missing > 0;

  // Return only aggregate, fixed-label diagnostics; never print names, IDs,
  // barcodes, amounts, recipe contents, operation payloads or raw exceptions.
  const report = {
    planStatus: needsReview ? 'review-required' : 'no-data-conflicts-detected',
    safeToApply: false,
    counts: {
      rows: input.rows.length, locations: plan.locations.length, products: plan.products.length,
      stock: snapshot.stock.length, catalog: snapshot.catalog.length,
      catalogDiscardCandidates: plan.discardedCatalogIds.length,
      mappedFurniture: plan.furnitureBindings.length
    },
    mappingIssues: groupIssues(plan.unresolved),
    references,
    serverDependencies: {
      emptySnapshot, archivePending: input.archivePending,
      consumptionRules: input.consumptionRules.length, missingConsumptionStock, consumptionUnitConflicts,
      restockEpisodes: input.restockEpisodeCount, inventoryOperations: input.inventoryOperationCount
    }
  };
  return { snapshot, plan, report };
}

export async function buildStorageMigrationReport(input) {
  return (await inspectStorageMigration(input)).report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new TypeError('Expected one export path');
    const input = parsePreflightExport(await readFile(process.argv[2], 'utf8'));
    const report = await buildStorageMigrationReport(input);
    console.log(JSON.stringify(report, null, 2));
    if (report.planStatus === 'review-required') process.exitCode = 2;
  } catch {
    // Files can contain household data. Keep failure output safe to share.
    console.error('Preflight could not read or validate the export. Check the file format and the legacy row identities locally.');
    process.exitCode = 1;
  }
}
