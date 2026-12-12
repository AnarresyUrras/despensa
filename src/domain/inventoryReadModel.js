import { optionalDate, requireCount, requireId } from './batchValidation.js';

const kinds = new Set(['product', 'stock_batch', 'recipe', 'cooked_batch',
  'plan', 'cook', 'log', 'catalog', 'shopping', 'purchase', 'cat']);
const counts = () => ({ medium: 0, small: 0 });
const sum = (a, b) => requireCount(requireCount(a) + requireCount(b));
const total = ({ medium, small }) => sum(medium, small);
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const byDate = field => (a, b) => {
  const first = optionalDate(a[field]);
  const second = optionalDate(b[field]);
  return (first === null ? (second === null ? 0 : 1) : second === null ? -1 : compare(first, second)) || compare(a.id, b.id);
};

function addCounts(target, source) {
  target.medium = sum(target.medium, source.medium);
  target.small = sum(target.small, source.small);
}

// Read-only projection. Derived totals are never persisted as inventory records.
// Do not use this as a mutation payload or a replacement for the server snapshot.
export function buildInventoryReadModel(snapshot, asOf) {
  if (snapshot?.domainVersion !== 2 || !Array.isArray(snapshot.rows)) {
    throw new TypeError('Expected an authoritative version 2 snapshot');
  }
  const date = optionalDate(asOf);
  if (date === null) throw new RangeError('A comparison date is required');
  const records = new Map();
  const groups = new Map([...kinds].map(kind => [kind, []]));
  for (const row of snapshot.rows) {
    if (!row || !kinds.has(row.kind)) throw new TypeError('Unsupported record kind');
    requireId(row.id);
    if (row.data?.id !== row.id || Array.isArray(row.data)) throw new TypeError('Record identity mismatch');
    if (records.has(row.id)) throw new RangeError('Duplicate household identifier');
    const data = structuredClone(row.data);
    records.set(row.id, data);
    groups.get(row.kind).push(data);
  }
  const products = groups.get('product').map(product => ({ product, batches: [],
    closed: 0, opened: 0, total: 0, usable: 0, expired: 0 }));
  const recipes = groups.get('recipe').map(recipe => ({ recipe, batches: [],
    physical: counts(), reserved: counts(), available: counts(), total: 0 }));
  const productById = new Map(products.map(view => [view.product.id, view]));
  const recipeById = new Map(recipes.map(view => [view.recipe.id, view]));
  const cookedById = new Map();
  const totals = { stockUnits: 0, usableStockUnits: 0, portions: 0, availablePortions: 0 };
  for (const batch of groups.get('stock_batch')) {
    const view = productById.get(batch.productId);
    if (!view) throw new RangeError('Unknown product for stock batch');
    const quantity = sum(batch.closed, batch.opened);
    const expiry = optionalDate(batch.expiry);
    const expired = expiry !== null && expiry < date;
    view.batches.push({ ...batch, expired });
    view.closed = sum(view.closed, batch.closed);
    view.opened = sum(view.opened, batch.opened);
    view.total = sum(view.total, quantity);
    view[expired ? 'expired' : 'usable'] = sum(view[expired ? 'expired' : 'usable'], quantity);
    totals.stockUnits = sum(totals.stockUnits, quantity);
    if (!expired) totals.usableStockUnits = sum(totals.usableStockUnits, quantity);
  }
  for (const batch of groups.get('cooked_batch')) {
    const view = recipeById.get(batch.recipeId);
    if (!view) throw new RangeError('Unknown recipe for cooked batch');
    total(batch);
    optionalDate(batch.preparedOn);
    optionalDate(batch.frozenOn);
    const item = { ...batch, reserved: counts(), available: { medium: batch.medium, small: batch.small } };
    view.batches.push(item);
    cookedById.set(item.id, item);
  }
  for (const plan of groups.get('plan')) {
    // Completed plans are history, not active reservations.
    if (plan.done === true) continue;
    if (plan.done !== false && plan.done != null) throw new TypeError('Invalid plan status');
    if (!recipeById.has(plan.recipeId) || !Array.isArray(plan.allocations)) throw new RangeError('Invalid active reservation');
    let allocated = 0;
    const seen = new Set();
    for (const allocation of plan.allocations) {
      const batch = cookedById.get(allocation.batchId);
      if (!batch || batch.recipeId !== plan.recipeId || seen.has(allocation.batchId)) {
        throw new RangeError('Invalid reservation batch');
      }
      seen.add(allocation.batchId);
      const quantity = total(allocation);
      if (quantity === 0) throw new RangeError('Empty reservation allocation');
      allocated = sum(allocated, quantity);
      addCounts(batch.reserved, allocation);
      if (batch.reserved.medium > batch.medium || batch.reserved.small > batch.small) {
        throw new RangeError('Reserved portions exceed physical quantities');
      }
      batch.available = { medium: batch.medium - batch.reserved.medium, small: batch.small - batch.reserved.small };
    }
    if (allocated === 0 || allocated !== requireCount(plan.portions)) throw new RangeError('Reservation total does not match plan');
  }
  for (const view of products) view.batches.sort(byDate('expiry'));
  for (const view of recipes) {
    view.batches.sort(byDate('preparedOn'));
    for (const batch of view.batches) {
      addCounts(view.physical, batch);
      addCounts(view.reserved, batch.reserved);
      addCounts(view.available, batch.available);
    }
    view.total = total(view.physical);
    totals.portions = sum(totals.portions, view.total);
    totals.availablePortions = sum(totals.availablePortions, total(view.available));
  }
  return { products, recipes, totals };
}
