import { normalizeIngredientName } from './ingredientMatching.js';
import { costExclusionPreference } from './recipeCostExclusions.js';
import { collectRecipeEquivalences, hasIngredientReference, ingredientReference, matchesProductReference, selectionReference } from './recipeEquivalences.js';

// Only a confirmed reusable reference or a normalized full-name match is
// eligible. Fuzzy suggestions are never automatically selected.
export function automaticIngredientReference(ingredient, stock = [], equivalences = [], storageVersion = 1) {
  if (hasIngredientReference(ingredient)) return null;
  const name = normalizeIngredientName(ingredient?.name);
  if (!name) return null;
  const valid = stock.filter(item => item?.id);
  const known = equivalences.filter(item => normalizeIngredientName(item.ingredientName) === name);
  // A stale/conflicting remembered mapping is not permission to guess a replacement.
  if (known.some(reference => !valid.some(item => matchesProductReference(reference, item)))) return null;
  const candidates = valid.filter(item => normalizeIngredientName(item.name) === name ||
    known.some(reference => matchesProductReference(reference, item)));
  if (!candidates.length) return null;
  // Multiple physical placements of the same normalized product are one
  // identity; different products (even sharing a label) require the user.
  if (candidates.length > 1 && (storageVersion !== 2 || !candidates[0].productId ||
    candidates.some(item => item.productId !== candidates[0].productId))) return null;
  const selected = [...candidates].sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)[0];
  const reference = selectionReference(selected, { storageVersion });
  return reference.stockId ? { ...reference, reuseMapping: true } : null;
}

export function completeIngredientReferences(ingredients, stock, meals, storageVersion) {
  const equivalences = collectRecipeEquivalences(meals);
  return ingredients.map(item => {
    const reference = automaticIngredientReference(item, stock, equivalences, storageVersion);
    return reference ? { ...item, ...reference } : item;
  });
}

// On a deliberate re-import, keep an existing assignment when precisely one
// old and one new row share the same label. Never copy a different ingredient's
// identity, or guess between duplicate ingredient rows.
export function prepareImportedRecipeDetails(draft, previous, stock, meals, storageVersion) {
  const previousIngredients = previous?.recipeIngredients ?? [];
  const names = draft.recipeIngredients.map(item => normalizeIngredientName(item.name));
  const equivalences = collectRecipeEquivalences(meals);
  const recipeIngredients = draft.recipeIngredients.map((item, index) => {
    const name = names[index];
    const old = previousIngredients.filter(row => normalizeIngredientName(row.name) === name);
    const exactOld = old.length === 1 && names.filter(value => value === name).length === 1 ? old[0] : null;
    const preferred = exactOld ? { ...item, ...costExclusionPreference(exactOld) } : item;
    if (old.some(hasIngredientReference)) {
      return exactOld ? { ...preferred, ...ingredientReference(exactOld) } : item;
    }
    const reference = automaticIngredientReference(item, stock, equivalences, storageVersion);
    return reference ? { ...preferred, ...reference } : preferred;
  });
  return { ...draft, recipeIngredients };
}
