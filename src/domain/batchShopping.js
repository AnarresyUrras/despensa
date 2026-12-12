import { optionalDate, requireCount, requireId } from './batchValidation.js';
import { requireCompatibleStockUnit } from './stockBatches.js';

// Match the server's v2 requirement calculation. Never persist derived rows.
export function deriveBatchShoppingRequirements(data, asOf) {
  const day = optionalDate(asOf);
  if (!day || data.stock?.length || data.freezerMeals?.length) throw new RangeError('Expected v2 inventory and comparison date');
  const products = new Map();
  const totals = new Map();
  const needs = new Map();
  const free = new Map();
  const sum = (a, b) => requireCount(requireCount(a) + requireCount(b));
  for (const product of data.products) {
    const id = requireId(product.id);
    if (products.has(id)) throw new RangeError('Duplicate product');
    requireCompatibleStockUnit(product.unit, product.unit);
    products.set(id, product);
  }
  for (const batch of data.stockBatches) {
    if (!products.has(batch.productId)) throw new RangeError('Unknown batch product');
    const quantity = sum(batch.closed, batch.opened);
    const expiry = optionalDate(batch.expiry);
    if (!expiry || expiry >= day) totals.set(batch.productId, sum(totals.get(batch.productId) ?? 0, quantity));
  }
  const recipes = new Map(data.recipes.map(recipe => [requireId(recipe.id), recipe]));
  if (recipes.size !== data.recipes.length) throw new RangeError('Duplicate recipe');
  for (const cook of data.cooks) {
    const recipe = recipes.get(cook.recipeId);
    if (!recipe) throw new RangeError('Unknown cooking recipe');
    for (const ingredient of recipe.ingredients ?? []) {
      const qty = requireCount(ingredient.qty);
      if (!qty) throw new RangeError('Empty ingredient');
      if (ingredient.productId != null) {
        const product = products.get(ingredient.productId);
        if (!product) throw new RangeError('Unknown ingredient product');
        requireCompatibleStockUnit(product.unit, ingredient.unit ?? product.unit);
        needs.set(product.id, sum(needs.get(product.id) ?? 0, qty));
      } else {
        const name = requireId(ingredient.name?.trim());
        const key = name.toLowerCase();
        const previous = free.get(key);
        free.set(key, { name: previous?.name ?? name, qty: sum(previous?.qty ?? 0, qty) });
      }
    }
  }
  const items = [];
  for (const product of products.values()) {
    const qty = Math.max(0, sum(needs.get(product.id) ?? 0, product.min ?? 0) - (totals.get(product.id) ?? 0));
    if (qty) items.push({ id: 'auto:' + product.id, productId: product.id, name: product.name, qty, unit: product.unit, auto: true, done: false });
  }
  for (const [key, ingredient] of free) items.push({ id: 'rez:' + key, ...ingredient, unit: null, auto: true, done: false });
  return items;
}

export function projectBatchShopping(data, asOf, now = Date.now()) {
  requireCount(now);
  const items = deriveBatchShoppingRequirements(data, asOf);
  const stored = new Map(data.shopping.map(item => [requireId(item.id), item]));
  if (stored.size !== data.shopping.length) throw new RangeError('Duplicate shopping identity');
  const history = data.shopping.filter(item => !item.id.startsWith('check:') && !item.id.startsWith('dismiss:') &&
    (!item.id.startsWith('auto:') || item.done === true) && !item.id.startsWith('rez:')).map(item => {
    const copy = structuredClone(item);
    if (copy.id.startsWith('auto:') && copy.done === true) {
      copy.requirementId = copy.id;
      copy.id = 'bought:legacy:' + copy.id;
    }
    return copy;
  });
  for (const item of items) {
    const dismissal = stored.get('dismiss:' + item.id);
    if (dismissal?.dismissalFor === item.id && dismissal.dismissedUntil > now) continue;
    const check = stored.get('check:' + item.id) ?? (item.id.startsWith('rez:') && stored.get(item.id)?.done === true ? stored.get(item.id) : null);
    const checked = Boolean(check && check.invalidated !== true && Number.isSafeInteger(check.qty) && check.qty >= item.qty && (check.unit ?? null) === item.unit &&
      (check.checkedFor === item.id || (check.id === item.id && check.done === true && check.auto === true)));
    history.push({ ...item, checked });
  }
  return history;
}
