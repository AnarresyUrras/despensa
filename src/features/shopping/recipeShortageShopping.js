import { recipePhysicalShortages } from '../recipes/recipePhysicalShortages.js';
import { normalizeIngredientName } from '../recipes/ingredientMatching.js';

export function plannedRecipeShortages(data) {
  const meals = [...(data.cooks || [])].sort((a, b) => a.slot - b.slot)
    .map(cook => data.freezerMeals.find(meal => meal.id === cook.mealId)).filter(Boolean);
  return recipePhysicalShortages(meals, data.stock, data.freezerMeals);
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

// Manual additions remain user-owned; the informational preview shows only the uncovered part.
export function unlistedRecipeShortages(data) {
  const listed = new Map((data.shopping || []).filter(item => !item.auto && !item.stockId &&
    item.id === 'physical-manual:' + shortageKey(item) && Number.isFinite(Number(item.qty)) && Number(item.qty) > 0)
    .map(item => [shortageKey(item), Number(item.qty)]));
  return plannedRecipeShortages(data).map(item => ({ ...item,
    qty: Math.max(0, item.qty - (listed.get(shortageKey(item)) || 0))
  })).filter(item => item.qty > 0);
}
