import { convertIngredientQuantity } from './ingredientConversion.js';
import { normalizeIngredientName } from './ingredientMatching.js';
import { collectRecipeEquivalences, matchesProductReference } from './recipeEquivalences.js';

// Resolve whole closed packages against the current household snapshot.
// This is a read-only proposal, not an inventory mutation.
export function planWholePackageConsumption(meal, stock = [], savedMeals = [], cookedServings = null) {
  const base = cookedServings === null ? 1 : meal.recipeServings;
  const target = cookedServings ?? 1;
  if (![base, target].every(value => Number.isSafeInteger(value) && value > 0)) throw new Error('Invalid cooking yield');
  const equivalences = collectRecipeEquivalences(savedMeals);
  const proposals = new Map();
  const unresolved = [];
  for (const ingredient of meal.recipeIngredients || []) {
    const name = normalizeIngredientName(ingredient.name);
    const references = equivalences.filter(ref => normalizeIngredientName(ref.ingredientName) === name);
    if (ingredient.stockId) references.push(ingredient);
    const candidates = stock.filter(product => product?.id && name && (
      references.some(ref => matchesProductReference(ref, product)) ||
      (!ingredient.stockId && normalizeIngredientName(product.name) === name)
    )).flatMap(product => {
      const conversion = convertIngredientQuantity(ingredient, { qty: product.packSize, unit: product.packUnit }, target, base);
      const qty = conversion.quantity;
      const closed = Number(product.closed);
      const total = (proposals.get(product.id)?.qty || 0) + qty;
      return Number.isSafeInteger(qty) && qty > 0 && Number.isSafeInteger(total) &&
        Number.isSafeInteger(closed) && total <= closed ? [{ product, total }] : [];
    });
    if (candidates.length !== 1) {
      unresolved.push(ingredient.name);
      continue;
    }
    const { product, total } = candidates[0];
    proposals.set(product.id, { stockId: product.id, name: product.name, qty: total });
  }
  return { ingredients: [...proposals.values()], unresolved };
}
