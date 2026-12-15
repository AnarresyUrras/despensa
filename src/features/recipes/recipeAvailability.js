import { convertIngredientQuantity } from './ingredientConversion.js';
import { normalizeIngredientName } from './ingredientMatching.js';
import { collectRecipeEquivalences, matchesProductReference } from './recipeEquivalences.js';
import { getAvailableQuantity } from '../inventory/stockPackageRules.js';

function physicalRequirement(ingredient) {
  for (const unit of ['g', 'ml', 'Stk']) {
    const result = convertIngredientQuantity(ingredient, { qty: 1, unit });
    if (result.status === 'converted') return { required: result.quantity, unit };
  }
  return { required: null, unit: null };
}

// Read-only allocation of current physical stock across planned recipes.
// A single product's contents cannot cover two requirements simultaneously.
export function recipeAvailability(plannedMeals = [], stock = [], savedMeals = plannedMeals) {
  const equivalences = collectRecipeEquivalences(savedMeals);
  const remaining = new Map(stock.filter(item => item?.id).map(item => [item.id, getAvailableQuantity(item)]));
  return plannedMeals.flatMap(meal => (meal.recipeIngredients || []).map(ingredient => {
    const name = normalizeIngredientName(ingredient.name);
    const { required, unit } = physicalRequirement(ingredient);
    const base = { name: ingredient.name, required, unit, available: 0, missing: null, estimated: false, status: 'review' };
    if (!name || required === null) return base;
    const references = equivalences.filter(item => normalizeIngredientName(item.ingredientName) === name);
    if (ingredient.stockId) references.push(ingredient);
    const candidates = stock.filter(item => item?.id && (references.some(ref => matchesProductReference(ref, item)) ||
      (!ingredient.stockId && normalizeIngredientName(item.name) === name)));
    let need = required;
    let available = 0;
    let uncertain = false;
    let estimated = false;
    const seen = new Set();
    for (const product of candidates) {
      if (seen.has(product.id)) continue;
      seen.add(product.id);
      const entry = remaining.get(product.id);
      if (!entry || entry.unit !== unit || !['known', 'partial'].includes(entry.status)) {
        uncertain = true;
        continue;
      }
      if (entry.status === 'partial') uncertain = true;
      available += entry.quantity;
      const allocated = Math.min(need, entry.quantity);
      if (allocated > 0 && entry.estimated) estimated = true;
      entry.quantity -= allocated;
      need -= allocated;
    }
    const missing = Math.max(0, need);
    return { ...base, available, estimated, missing: missing > 0 && uncertain ? null : missing,
      status: missing === 0 ? 'available' : uncertain ? 'review' : 'short' };
  }));
}
