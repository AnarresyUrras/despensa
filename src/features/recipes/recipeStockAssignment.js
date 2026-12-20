import { selectionReference } from './recipeEquivalences.js';

// Narrow recipe-only edit. Keep the original ingredient, other ingredients,
// serving size, preparation steps and inventory exactly as they were.
export function planRecipeStockAssignment(data, { mealId, index, expectedIngredients, stockId }) {
  const meal = data.freezerMeals.find(item => item.id === mealId);
  const ingredients = meal?.recipeIngredients;
  if (!Number.isInteger(index) || index < 0 || !ingredients?.[index] ||
      JSON.stringify(ingredients) !== JSON.stringify(expectedIngredients)) {
    throw new Error('Das Rezept wurde geändert. Bitte öffne die Zuordnung erneut.');
  }
  const link = selectionReference(data.stock.find(item => item.id === stockId));
  if (!link.stockId) throw new Error('Dieses Produkt ist nicht mehr im Vorrat. Bitte wähle ein anderes.');
  const ingredient = ingredients[index];
  if (ingredient.stockId === link.stockId) return { meal, ingredients };
  const next = { ...ingredient };
  for (const key of ['stockId', 'productId', 'productEan', 'catalogProductId', 'reuseMapping']) delete next[key];
  return { meal, ingredients: ingredients.map((item, i) => i === index ? { ...next, ...link } : item) };
}
