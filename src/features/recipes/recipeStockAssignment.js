import { selectResolvedStock } from '../../domain/normalizedHousehold.js';
import { physicalRequirement } from './recipeAvailability.js';
import { convertIngredientQuantity } from './ingredientConversion.js';
import { ingredientReference, selectionReference } from './recipeEquivalences.js';

// Narrow recipe-only edit. Keep the original ingredient, other ingredients,
// serving size, preparation steps and inventory exactly as they were.
export function planRecipeStockAssignment(data, { mealId, index, expectedIngredients, stockId, productId, allocations, reuseMapping }) {
  const meal = data.freezerMeals.find(item => item.id === mealId);
  const ingredients = meal?.recipeIngredients;
  if (!Number.isInteger(index) || index < 0 || !ingredients?.[index] ||
      JSON.stringify(ingredients) !== JSON.stringify(expectedIngredients)) {
    throw new Error('Das Rezept wurde geändert. Bitte öffne die Zuordnung erneut.');
  }
  if (reuseMapping !== undefined && typeof reuseMapping !== 'boolean') throw new TypeError('Invalid reuse preference');
  // A recipe price needs the actual catalog product, not a physical stock
  // placement. Preserve an existing placement only when reselecting its
  // original product; never fabricate one for a product without stock.
  if (productId !== undefined) {
    if (data.storageVersion !== 2 || stockId !== undefined || allocations !== undefined ||
        typeof productId !== 'string' || !productId.trim()) throw new TypeError('Invalid catalog product assignment');
    const product = data.products?.find(item => item.id === productId);
    if (!product) throw new Error('Dieses Produkt ist nicht mehr im Produktkatalog. Bitte wähle ein anderes.');
    const ingredient = ingredients[index];
    const currentProductId = ingredient.productId ?? data.stock.find(item => item.id === ingredient.stockId)?.productId;
    const link = ingredientReference({ productId, productEan: product.ean,
      ...(currentProductId === productId && ingredient.stockId ? {stockId:ingredient.stockId} : {}) });
    if (!link.productId) throw new TypeError('Invalid catalog product ID');
    const next = { ...ingredient };
    for (const key of ['stockId', 'productId', 'productEan', 'catalogProductId', 'reuseMapping']) delete next[key];
    Object.assign(next, link);
    if (reuseMapping !== undefined) next.reuseMapping = reuseMapping;
    if (JSON.stringify(next) === JSON.stringify(ingredient)) return { meal, ingredients };
    return { meal, ingredients: ingredients.map((item, i) => i === index ? next : item) };
  }
  if (allocations) {
    if (reuseMapping !== undefined) throw new TypeError('Reuse requires a single product');
    const resolved = data.storageVersion === 2 ? selectResolvedStock(data) : data.stock;
    const rows = allocateIngredient(ingredients[index], allocations, resolved, data.storageVersion);
    return { meal, ingredients: [...ingredients.slice(0, index), ...rows, ...ingredients.slice(index + 1)] };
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
  if (ingredient.stockId === link.stockId && (!normalized || ingredient.productId === link.productId) &&
      (reuseMapping === undefined || Boolean(ingredient.reuseMapping) === reuseMapping)) {
    return { meal, ingredients };
  }
  const next = { ...ingredient };
  for (const key of ['stockId', 'productId', 'productEan', 'catalogProductId', 'reuseMapping']) delete next[key];
  return { meal, ingredients: ingredients.map((item, i) => i === index ? { ...next, ...link, ...(reuseMapping === undefined ? {} : {reuseMapping}) } : item) };
}

// Represent each chosen package source as an ordinary structured ingredient.
// This keeps scaling, recipe edits and the atomic cooking workflow on one path.
export function allocateIngredient(ingredient, allocations, stock, storageVersion) {
  const { required, unit } = physicalRequirement(ingredient);
  const base = { ...ingredient, unit };
  for (const key of ['stockId', 'productId', 'productEan', 'catalogProductId', 'reuseMapping']) delete base[key];
  const seen = new Set();
  let remaining = required;
  if (!required || !Array.isArray(allocations) || !allocations.length) throw new RangeError('Invalid allocation');
  const rows = allocations.map(({ stockId, qty }) => {
    const item = stock.find(entry => entry.id === stockId);
    const packages = convertIngredientQuantity({ qty, unit }, { qty: item?.packSize, unit: item?.packUnit }).quantity;
    const link = selectionReference(item, { storageVersion });
    if (!link.stockId || (storageVersion === 2 && !link.productId) || seen.has(stockId) ||
        !Number.isFinite(qty) || qty <= 0 || qty > remaining ||
        !Number.isSafeInteger(packages) || packages <= 0 || !(packages <= item.closed)) {
      throw new RangeError('Invalid allocation');
    }
    remaining -= qty;
    seen.add(stockId);
    return { ...base, qty, ...link };
  });
  if (remaining > 0) rows.push({ ...base, qty: remaining });
  return ingredient.shoppingIngredientId ? rows.map((row,index)=>index ? {...row,shoppingIngredientId:crypto.randomUUID()} : row) : rows;
}
