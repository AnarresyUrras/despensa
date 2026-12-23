import { selectResolvedStock } from '../../domain/normalizedHousehold.js';
import { normalizePackageMetadata } from '../inventory/stockPackageRules.js';
import { recommendRecipes } from '../recipes/recipeRecommendations.js';
import { normalizeIngredientName } from '../recipes/ingredientMatching.js';
import { shortageKey } from './recipeShortageShopping.js';

// Use the same physical-manual identity and guarded shopping RPC as planned
// cooking shortages. The recommendation itself never executes a mutation.
export function recommendationShoppingEntries(data, recommendation) {
  if (!recommendation) return [];
  const groups = new Map();
  for (const row of recommendation.rows) {
    if (!row.unit || !row.name?.trim()) continue;
    const key = shortageKey(row);
    const group = groups.get(key) || { name: row.name.trim(), unit: row.unit, qty: 0, review: false };
    if (row.status === 'review') group.review = true;
    if (row.status === 'short') group.qty += row.missing;
    groups.set(key, group);
  }
  const planned = new Map();
  for (const row of recommendation.reservedRows || []) {
    if (!row.unit || !row.name?.trim()) continue;
    const key = shortageKey(row);
    const group = planned.get(key) || { qty: 0, review: false };
    if (row.status === 'review') group.review = true;
    if (row.status === 'short') group.qty += row.missing;
    planned.set(key, group);
  }
  return [...groups.entries()].flatMap(([key, group]) => {
    if (group.review || group.qty <= 0) return [];
    const id = 'physical-manual:' + key;
    const existing = (data.shopping || []).find(item => item.id === id);
    if (existing && (existing.done !== false || existing.auto || existing.stockId || existing.productId || shortageKey(existing) !== key)) return [];
    const otherQty = (data.shopping || []).filter(item => item.id !== id && item.done === false && !item.auto &&
      !item.stockId && !item.productId && normalizeIngredientName(item.name) === normalizeIngredientName(group.name))
      .reduce((sum, item) => {
        const packageInfo = normalizePackageMetadata({ packSize: item.qty, packUnit: item.unit });
        return sum + (packageInfo.packUnit === group.unit ? packageInfo.packSize : 0);
      }, 0);
    const reserved = planned.get(key);
    const requested = group.qty + (reserved && !reserved.review ? reserved.qty : 0);
    const qty = Math.max(0, requested - otherQty);
    if (!Number.isFinite(qty) || qty > Number.MAX_SAFE_INTEGER) return [];
    const currentQty = Number(existing?.qty || 0);
    // Decimal ingredients can sum to a tiny machine-precision residual.
    // Do not create or enlarge a physical row solely because of that artifact.
    const tolerance = Math.min(1e-8, Math.max(requested, otherQty, currentQty) * Number.EPSILON * 8);
    if (qty <= currentQty + tolerance) return [];
    return [{ id, name: existing?.name ?? group.name, unit: group.unit, qty,
      expected: existing ? structuredClone(existing) : null }];
  });
}

export function prepareRecommendationShopping(data, { mealId, servings, day }) {
  const stock = data.storageVersion === 2 ? selectResolvedStock(data) : data.stock;
  const recommendation = recommendRecipes({ recipes: data.freezerMeals, stock, cooks: data.cooks,
    targetServings: servings, day }).find(entry => entry.meal.id === mealId);
  return recommendationShoppingEntries(data, recommendation);
}

export function applyRecommendationShopping(data, entries) {
  for (const { id, name, unit, qty } of entries) {
    const current = data.shopping.find(item => item.id === id);
    if (current) current.qty = qty;
    else data.shopping.push({ id, name, unit, qty, done: false });
  }
}
