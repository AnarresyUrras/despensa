import { optionalDate, requireCount, requireId } from './batchValidation.js';
import { convertLegacyMeal } from './cookedBatches.js';
import { convertLegacyStock } from './stockBatches.js';

const LEGACY_COLLECTIONS = [
  'stock', 'freezerMeals', 'freezerLog', 'catalog', 'shopping',
  'plan', 'purchases', 'cooks', 'categories'
];
const BATCH_COLLECTIONS = ['products', 'stockBatches', 'recipes', 'cookedBatches'];
const stringId = value => requireId(Number.isSafeInteger(value) ? String(value) : value);
const nameKey = value => String(value || '').trim().toLowerCase();
const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;

class MigrationBlocker extends Error {
  constructor(collection, id, code, message) {
    super(message);
    this.issue = { collection, id, code, message };
  }
}

function block(collection, id, code, message) {
  throw new MigrationBlocker(collection, id, code, message);
}

function checkRecord(collection, id, action) {
  try {
    return action();
  } catch (error) {
    if (error instanceof MigrationBlocker) throw error;
    block(collection, id, 'INVALID_RECORD', error.message);
  }
}

function claimId(ids, id, collection) {
  if (ids.has(id)) block(collection, id, 'ID_COLLISION', 'Identifier already exists in this household');
  ids.add(id);
}

function collectionRecords(source, collection) {
  if (!Object.hasOwn(source, collection)) return [];
  const records = source[collection];
  if (!Array.isArray(records)) block(collection, null, 'INVALID_COLLECTION', 'Expected an array of records');
  return records;
}

function requireReference(value, targets, collection, id) {
  const targetId = stringId(value);
  if (!targets.has(targetId)) block(collection, id, 'UNRESOLVED_REFERENCE', 'Referenced entity does not exist');
  return targetId;
}

function mapIngredients(recipe, products) {
  if (recipe.ingredients == null) return;
  if (!Array.isArray(recipe.ingredients)) throw new TypeError('Invalid ingredient collection');
  recipe.ingredients = recipe.ingredients.map(ingredient => {
    if (!ingredient || typeof ingredient !== 'object' || Array.isArray(ingredient)) {
      throw new TypeError('Invalid ingredient');
    }
    if (Object.hasOwn(ingredient, 'productId')) throw new TypeError('Unexpected new-domain ingredient reference');
    const { stockId, ...metadata } = ingredient;
    let productId = null;
    if (stockId != null && stockId !== '') {
      productId = requireReference(stockId, products, 'freezerMeals', recipe.id);
    } else if (nameKey(ingredient.name)) {
      const matches = [...products.values()].filter(product => nameKey(product.name) === nameKey(ingredient.name));
      if (matches.length > 1) block('freezerMeals', recipe.id, 'AMBIGUOUS_REFERENCE', 'Ingredient matches multiple products');
      productId = matches[0]?.id ?? null;
    }
    return { ...metadata, productId };
  });
}

function mapPlans(plans, recipes, batches) {
  const remaining = new Map(batches.map(batch => [batch.recipeId, { ...batch }]));
  const active = [];
  for (const plan of plans) {
    if (plan.done === true) continue;
    checkRecord('plan', plan.id, () => {
      if (plan.done != null && plan.done !== false) throw new TypeError('Invalid plan status');
      if (Object.hasOwn(plan, 'recipeId') || Object.hasOwn(plan, 'allocations')) throw new TypeError('Unexpected new-domain plan');
      plan.recipeId = requireReference(plan.mealId, recipes, 'plan', plan.id);
      delete plan.mealId;
      if (!optionalDate(plan.date)) throw new TypeError('Missing plan date');
      if (requireCount(plan.portions) === 0) throw new RangeError('Empty active reservation');
      active.push(plan);
    });
  }
  // Legacy plans have no size preference. Retain the former M-first
  // completion rule, with deterministic chronological allocation.
  active.sort((a, b) => compareText(a.date, b.date) || compareText(a.id, b.id));
  for (const plan of active) {
    const batch = remaining.get(plan.recipeId);
    if (!batch || plan.portions > batch.medium + batch.small) {
      block('plan', plan.id, 'INSUFFICIENT_RESERVATION', 'Active reservations exceed the available portions');
    }
    const medium = Math.min(plan.portions, batch.medium);
    const small = plan.portions - medium;
    batch.medium -= medium;
    batch.small -= small;
    plan.allocations = [{ batchId: batch.id, medium, small }];
  }
}

function mapShopping(shopping, products) {
  for (const item of shopping) {
    // Completed purchases and invalidated decisions are historical records.
    if (item.done === true || item.invalidated === true) continue;
    checkRecord('shopping', item.id, () => {
      if (Object.hasOwn(item, 'productId')) throw new TypeError('Unexpected new-domain shopping reference');
      if (item.stockId != null && item.stockId !== '') {
        item.productId = requireReference(item.stockId, products, 'shopping', item.id);
        delete item.stockId;
      }
      // Product IDs are retained, so deterministic decision IDs remain stable.
      // Derived requirements may be absent when a decision dismisses them.
      for (const target of [item.id, item.checkedFor, item.dismissalFor]) {
        if (typeof target === 'string' && target.startsWith('auto:')) {
          const productId = requireReference(target.slice(5), products, 'shopping', item.id);
          if (item.productId && item.productId !== productId) throw new TypeError('Conflicting shopping product reference');
        }
      }
    });
  }
}

// Pure, one-household preflight. It never writes to the database or cache.
// A successful candidate is NOT authorization to activate the new domain.
// Repeating preflight on the same legacy snapshot yields the same candidate.
export function prepareDomainMigration(input) {
  try {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      block(null, null, 'INVALID_SNAPSHOT', 'Expected a household snapshot');
    }
    const source = structuredClone(input);
    const candidate = structuredClone(input);
    const ids = new Set();
    const mappings = [];
    for (const key of BATCH_COLLECTIONS) {
      if (collectionRecords(source, key).length > 0) block(key, null, 'MIXED_DOMAIN', 'New-domain records already exist');
      candidate[key] = [];
    }
    for (const key of LEGACY_COLLECTIONS) {
      if (!Object.hasOwn(source, key) && key === 'categories') continue;
      candidate[key] = collectionRecords(candidate, key).map(record => checkRecord(key, null, () => {
        if (!record || typeof record !== 'object' || Array.isArray(record)) throw new TypeError('Invalid record');
        const id = stringId(record.id);
        claimId(ids, id, key);
        return { ...record, id };
      }));
    }
    for (const stock of candidate.stock) {
      checkRecord('stock', stock.id, () => {
        const batchId = 'stock-batch:legacy:' + stock.id;
        const { product, batch, unallocatedMetadata } = convertLegacyStock(stock, batchId);
        candidate.products.push(product);
        if (batch) {
          claimId(ids, batch.id, 'stockBatches');
          candidate.stockBatches.push(batch);
        }
        mappings.push({ legacyKind: 'stock', legacyId: stock.id, entityId: product.id, batchId: batch?.id ?? null, unallocatedMetadata });
      });
    }
    for (const meal of candidate.freezerMeals) {
      checkRecord('freezerMeals', meal.id, () => {
        const batchId = 'cooked-batch:legacy:' + meal.id;
        const { recipe, batch } = convertLegacyMeal(meal, batchId);
        candidate.recipes.push(recipe);
        if (batch) {
          claimId(ids, batch.id, 'cookedBatches');
          candidate.cookedBatches.push(batch);
        }
        const unallocatedMetadata = batch ? null : {
          preparedOn: optionalDate(meal.date), frozenOn: optionalDate(meal.frozenOn),
          location: meal.location ?? null, box: meal.box ?? ''
        };
        mappings.push({ legacyKind: 'meal', legacyId: meal.id, entityId: recipe.id, batchId: batch?.id ?? null, unallocatedMetadata });
      });
    }
    const products = new Map(candidate.products.map(product => [product.id, product]));
    const recipes = new Map(candidate.recipes.map(recipe => [recipe.id, recipe]));
    for (const recipe of candidate.recipes) {
      checkRecord('freezerMeals', recipe.id, () => mapIngredients(recipe, products));
    }
    for (const cook of candidate.cooks) {
      checkRecord('cooks', cook.id, () => {
        if (Object.hasOwn(cook, 'recipeId')) throw new TypeError('Unexpected new-domain cooking reference');
        cook.recipeId = requireReference(cook.mealId, recipes, 'cooks', cook.id);
        delete cook.mealId;
      });
    }
    mapPlans(candidate.plan, recipes, candidate.cookedBatches);
    mapShopping(candidate.shopping, products);
    candidate.stock = [];
    candidate.freezerMeals = [];
    return { ready: true, candidate, ledger: { version: 2, source, mappings }, issues: [] };
  } catch (error) {
    const issue = error instanceof MigrationBlocker ? error.issue : {
      collection: null, id: null, code: 'INVALID_SNAPSHOT', message: error.message
    };
    return { ready: false, candidate: null, ledger: null, issues: [issue] };
  }
}
