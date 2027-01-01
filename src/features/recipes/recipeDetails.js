import { ingredientReference } from './recipeEquivalences.js';
import { costExclusionPreference } from './recipeCostExclusions.js';

const string = value => typeof value === 'string' ? value : '';

// Recipe yield is independent of stored freezer portions. Culinary quantities
// are independent of the inventory ingredient list and never drive deductions.
export function createRecipeDetailsDraft(meal = {}, linked = false) {
  return {
    recipeServings: Number.isSafeInteger(meal.recipeServings) && meal.recipeServings > 0
      ? String(meal.recipeServings) : '',
    recipeSteps: Array.isArray(meal.recipeSteps) ? meal.recipeSteps.map(string) : [],
    recipeIngredients: Array.isArray(meal.recipeIngredients) ? meal.recipeIngredients.map((item,index) => ({
      name: string(item?.name),
      qty: typeof item?.qty === 'number' || typeof item?.qty === 'string' ? String(item.qty) : '',
      unit: string(item?.unit),
      ...ingredientReference(item), ...costExclusionPreference(item),
      ...(item.shoppingIngredientId || linked ? { shoppingIngredientId: item.shoppingIngredientId || "legacy:" + index } : {})
    })) : []
  };
}

function culinaryQuantity(value) {
  const text = string(value).trim();
  if (!text) return null;
  if (!/^[+-]?\d+(?:[.,]\d+)?$/.test(text)) return text;
  const numeric = Number(text.replace(',', '.'));
  if (!Number.isFinite(numeric) || numeric <= 0) throw new Error('Bitte eine positive Zutatenmenge angeben.');
  return numeric;
}

export function serializeRecipeDetails(draft) {
  const rawServings = string(draft.recipeServings).trim();
  const servings = rawServings ? Number(rawServings) : null;
  if (rawServings && (!/^\d+$/.test(rawServings) || !Number.isSafeInteger(servings) || servings <= 0)) {
    throw new Error('Bitte eine gültige Anzahl Rezeptportionen angeben.');
  }
  const recipeSteps = draft.recipeSteps.map(step => {
    const value = string(step).trim();
    if (!value) throw new Error('Bitte leere Zubereitungsschritte entfernen oder ausfüllen.');
    return value;
  });
  const recipeIngredients = draft.recipeIngredients.map(ingredient => {
    const name = string(ingredient.name).trim();
    if (!name) throw new Error('Bitte einen Namen für jede Rezeptzutat angeben.');
    return { name, qty: culinaryQuantity(ingredient.qty), unit: string(ingredient.unit).trim(),
      ...ingredientReference(ingredient), ...costExclusionPreference(ingredient), ...(ingredient.shoppingIngredientId ? { shoppingIngredientId: ingredient.shoppingIngredientId } : {}) };
  });
  return { recipeServings: servings, recipeSteps, recipeIngredients };
}

// Do not introduce empty metadata on unrelated edits to existing legacy meals.
export function recipeDetailsForSave(draft, original = {}) {
  if (draft === undefined) return {};
  const details = serializeRecipeDetails(draft);
  return details.recipeServings !== null || details.recipeSteps.length || details.recipeIngredients.length ||
    ['recipeServings', 'recipeSteps', 'recipeIngredients'].some(key => Object.hasOwn(original, key)) ? details : {};
}

// Cloud rollout is enabled after the versioned migration; explicit false is a rollback switch.
export function isStructuredRecipeEditingEnabled(cloud, setting) {
  return !cloud || setting !== 'false';
}

export function recipeServingCount(raw) {
  const text = String(raw ?? '').trim();
  const count = Number(text);
  return /^\d+$/.test(text) && Number.isSafeInteger(count) && count > 0 ? count : null;
}

function gcd(a, b) {
  while (b) [a, b] = [b, a % b];
  return a;
}

function scaleAmount(raw, base, target) {
  const value = raw.trim();
  const fraction = /^(?:(\d{1,15})\s+)?(\d{1,15})\s*[/⁄]\s*(\d{1,15})$/u.exec(value);
  if (fraction) {
    const denominator = BigInt(fraction[3]);
    const numerator = BigInt(fraction[1] || 0) * denominator + BigInt(fraction[2]);
    if (denominator === 0n || numerator === 0n) return null;
    const a = numerator * BigInt(target);
    const b = denominator * BigInt(base);
    const divisor = gcd(a, b);
    return b === divisor ? String(a / divisor) : `${a / divisor}/${b / divisor}`;
  }
  if (!/^\d+(?:[.,]\d+)?$/u.test(value)) return null;
  const numeric = Number(value.replace(',', '.'));
  const scaled = numeric / base * target;
  if (!Number.isFinite(scaled) || scaled <= 0 || scaled > Number.MAX_SAFE_INTEGER) return null;
  // Round to practical decimal precision, never silently round a positive amount to zero.
  const rounded = scaled.toFixed(6).replace(/\.?0+$/u, '');
  return Number(rounded) > 0 ? rounded : null;
}

function scaleQuantity(raw, base, target) {
  if (typeof raw !== 'string' || !raw.trim()) return raw;
  const range = /^(.+?)\s*([-–—])\s*(.+)$/u.exec(raw);
  if (range) {
    const lower = scaleAmount(range[1], base, target);
    const upper = scaleAmount(range[3], base, target);
    return lower !== null && upper !== null ? `${lower}${range[2]}${upper}` : raw;
  }
  return scaleAmount(raw, base, target) ?? raw;
}

// Only culinary quantities are scaled. Unknown or unsupported amounts remain
// editable. Use an unchanged base draft when the user adjusts repeatedly.
export function scaleRecipeDetails(draft, targetServings) {
  const base = recipeServingCount(draft.recipeServings);
  const target = recipeServingCount(targetServings);
  return {
    ...draft,
    recipeServings: String(targetServings ?? ''),
    recipeIngredients: base === null || target === null || base === target ? draft.recipeIngredients
      : draft.recipeIngredients.map(item => ({ ...item, qty: scaleQuantity(item.qty, base, target) }))
  };
}
