import { normalizePackageMetadata } from '../../domain/stockPackageRules.js';
import { convertIngredientQuantity } from './ingredientConversion.js';
import { normalizeIngredientName } from './ingredientMatching.js';
import { collectRecipeEquivalences, ingredientCandidates } from './recipeEquivalences.js';

const bounded = value => Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
const precision = value => Number(value.toPrecision(15));

// Opened remaining is aggregate, not a per-container measurement.
export function measuredStockPlan(stock, amount) {
  const metadata = normalizePackageMetadata(stock);
  const size = metadata.packSize;
  const { closed, opened } = stock;
  const piece = metadata.packUnit === 'Stk';
  if (!size || !bounded(amount) || !amount || (piece && !Number.isInteger(amount)) ||
      ![closed, opened].every(value => Number.isSafeInteger(value) && value >= 0) ||
      !bounded((closed + opened) * size)) return null;

  const factor = size / Number(stock.packSize);
  let needed = amount;
  if (opened) {
    const raw = stock.openedRemaining;
    const remainder = typeof raw === 'number' ? precision(raw * factor) : null;
    if (remainder !== null && (!bounded(remainder) || remainder > opened * size ||
        (piece && !Number.isInteger(remainder)))) return null;
    if (stock.remainingEstimated === true || remainder === null || (opened > 1 && amount < remainder)) {
      // Uncertain open stock stays intact. A known whole closed-package
      // deduction is still possible without pretending to measure it.
      const count = precision(amount / size);
      return Number.isSafeInteger(count) && count <= closed ? {
        closed: closed - count, opened, openedRemaining: raw ?? null,
        remainingEstimated: stock.remainingEstimated === true
      } : null;
    }
    if (amount < remainder) return {
      closed, opened, openedRemaining: precision((remainder - amount) / factor), remainingEstimated: false
    };
    needed = precision(amount - remainder);
  }
  if (needed > closed * size) return null;
  const packages = Math.ceil(precision(needed / size));
  const remaining = precision(packages * size - needed);
  if (!bounded(remaining) || remaining >= size) return null;
  return { closed: closed - packages, opened: remaining ? 1 : 0,
    openedRemaining: remaining ? precision(remaining / factor) : null, remainingEstimated: false };
}

export function planMeasuredRecipeConsumption(meal, stock = [], savedMeals = [], cookedServings = null) {
  const base = cookedServings === null ? 1 : meal.recipeServings;
  const target = cookedServings ?? 1;
  if (![base, target].every(value => Number.isSafeInteger(value) && value > 0)) throw new Error('Invalid cooking yield');
  const equivalences = collectRecipeEquivalences(savedMeals);
  const proposals = new Map();
  const unresolved = [];
  for (const ingredient of meal.recipeIngredients || []) {
    const name = normalizeIngredientName(ingredient.name);
    const candidates = (name ? ingredientCandidates(ingredient, stock,
      ingredient.productId || ingredient.stockId ? [] : equivalences, name, normalizeIngredientName) : []).flatMap(product => {
      if (['readyMeal','other'].includes(product.usage) ||
          (ingredient.productId && ingredient.stockId && ingredient.stockId !== product.id)) return [];
      const metadata = normalizePackageMetadata(product);
      const conversion = convertIngredientQuantity(ingredient, { qty: product.packSize, unit: product.packUnit }, target, base);
      if (conversion.quantity === null || !metadata.packSize) return [];
      const physical = precision(conversion.quantity * metadata.packSize + (proposals.get(product.id)?.physical || 0));
      const next = measuredStockPlan(product, physical);
      return next ? [{ stockId: product.id, name: product.name, qty: precision(physical / metadata.packSize),
        physical, unit: metadata.packUnit, next }] : [];
    });
    if (candidates.length !== 1) unresolved.push(ingredient.name);
    else proposals.set(candidates[0].stockId,candidates[0]);
  }
  return { ingredients: [...proposals.values()], unresolved };
}
