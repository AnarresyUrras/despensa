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
  const stock = data.stock.find(item => item.id === stockId);
  const normalized = data.storageVersion === 2;
  const product = normalized && stock ? data.products?.find(item => item.id === stock.productId) : null;
  const link = selectionReference(normalized && product ? { ...stock, ean: product.ean } : stock,
    { storageVersion: data.storageVersion });
  if (!link.stockId || (normalized && (!product || !link.productId))) {
    throw new Error('Dieses Produkt ist nicht mehr im Vorrat. Bitte wähle ein anderes.');
  }
  const ingredient = ingredients[index];
  if (ingredient.stockId === link.stockId && (!normalized || ingredient.productId === link.productId)) {
    return { meal, ingredients };
  }
  const next = { ...ingredient };
  for (const key of ['stockId', 'productId', 'productEan', 'catalogProductId', 'reuseMapping']) delete next[key];
  return { meal, ingredients: ingredients.map((item, i) => i === index ? { ...next, ...link } : item) };
}
