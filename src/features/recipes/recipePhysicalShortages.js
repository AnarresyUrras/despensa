import { recipeAvailability } from './recipeAvailability.js';
import { normalizeIngredientName } from './ingredientMatching.js';

// Read-only physical requirements. Unknown amounts require review, not a purchase.
export function recipePhysicalShortages(plannedMeals = [], stock = [], savedMeals = plannedMeals) {
  const rows = recipeAvailability(plannedMeals, stock, savedMeals);
  const groups = new Map();
  let offset = 0;
  for (const meal of plannedMeals) {
    for (const ingredient of meal.recipeIngredients || []) {
      const row = rows[offset++];
      if (!row.unit || !normalizeIngredientName(ingredient.name)) continue;
      const key = JSON.stringify([normalizeIngredientName(ingredient.name), row.unit]);
      const group = groups.get(key) || { name: ingredient.name.trim(), unit: row.unit, qty: 0, recipes: new Set(), uncertain: false };
      if (row.status === 'review') group.uncertain = true;
      if (row.status === 'short' && row.missing > 0) {
        group.qty += row.missing;
        group.recipes.add(meal.name);
      }
      groups.set(key, group);
    }
  }
  return [...groups.values()].filter(group => !group.uncertain && group.qty > 0)
    .map(({ name, unit, qty, recipes }) => ({ name, unit, qty, recipes: [...recipes] }));
}
