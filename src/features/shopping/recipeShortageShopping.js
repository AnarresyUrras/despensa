import { selectResolvedStock } from '../../domain/normalizedHousehold.js';
import { recipePhysicalShortages } from '../recipes/recipePhysicalShortages.js';
import { normalizeIngredientName } from '../recipes/ingredientMatching.js';

export function plannedRecipeShortages(data) {
  const meals = [...(data.cooks || [])].sort((a, b) => a.slot - b.slot)
    .map(cook => data.freezerMeals.find(meal => meal.id === cook.mealId)).filter(Boolean);
  const stock = data.storageVersion === 2 ? selectResolvedStock(data) : data.stock;
  return recipePhysicalShortages(meals, stock, data.freezerMeals);
}

export function shortageKey(shortage) {
  return JSON.stringify([normalizeIngredientName(shortage.name), shortage.unit]);
}

// Explicit manual shopping snapshot. Never link physical quantities to package purchases.
export function addPlannedShortages(data, selectedKeys = []) {
  const selected = new Set(selectedKeys);
  for (const shortage of plannedRecipeShortages(data)) {
    const key = shortageKey(shortage);
    if (!selected.has(key)) continue;
    const id = 'physical-manual:' + key;
    const existing = data.shopping.find(item => item.id === id);
    if (existing) {
      if (!existing.done && !existing.auto && !existing.stockId && existing.unit === shortage.unit &&
          normalizeIngredientName(existing.name) === normalizeIngredientName(shortage.name)) {
        existing.qty = shortage.qty;
      }
      continue;
    }
    data.shopping.push({ id, name: shortage.name, qty: shortage.qty, unit: shortage.unit, done: false });
  }
}

// The v2 RPC accepts only manual physical shortage rows, with the original
// row as a concurrency precondition. Stock and recipe snapshots stay read-only.
export function planNormalizedRecipeShortages(data, selectedKeys) {
  const selected = new Set(selectedKeys);
  const existingRows = new Map(data.shopping.map(item => [item.id, item]));
  return plannedRecipeShortages(data).flatMap(shortage => {
    const key = shortageKey(shortage);
    if (!selected.has(key)) return [];
    const id = 'physical-manual:' + key;
    const existing = existingRows.get(id);
    if (existing && (existing.done !== false || existing.auto || existing.stockId || existing.productId ||
      shortageKey(existing) !== key || existing.qty === shortage.qty)) return [];
    return [{ id, name: existing?.name ?? shortage.name, qty: shortage.qty, unit: shortage.unit,
      expected: existing ? structuredClone(existing) : null }];
  });
}

// Manual additions remain user-owned; the informational preview shows only the uncovered part.
export function unlistedRecipeShortages(data) {
  const listed = new Map();
  for (const item of data.shopping || []) {
    if (item.done || item.auto || item.stockId || !item.id.startsWith('physical-manual:') || !Number.isFinite(Number(item.qty)) || Number(item.qty) <= 0) continue;
    const key = shortageKey(item);
    listed.set(key,(listed.get(key)||0)+Number(item.qty));
  }
  return plannedRecipeShortages(data).map(item => ({ ...item,
    qty: Math.max(0, item.qty - (listed.get(shortageKey(item)) || 0))
  })).filter(item => item.qty > 0);
}
