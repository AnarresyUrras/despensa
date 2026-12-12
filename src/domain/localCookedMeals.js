import { appendCookedBatch, convertLegacyMeal } from './cookedBatches.js';
import { optionalDate, requireCount } from './batchValidation.js';
import { selectCookedBatches } from './batchSelection.js';

// Local/demo compatibility only: legacy views still edit meal-shaped objects.
// A converted recipe has exactly one canonical recipe and independent batches.
// Its meal-shaped view must never be persisted as another physical stock record.
const batchList = (data, id) => (data.cookedBatches ?? []).filter(batch => batch.recipeId === id);
const counts = batches => batches.reduce((result, batch) => ({
  medium: requireCount(result.medium + requireCount(batch.medium)),
  small: requireCount(result.small + requireCount(batch.small))
}), { medium: 0, small: 0 });
const active = batches => batches.filter(batch => batch.medium + batch.small > 0);
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const ordered = batches => [...batches].sort((a, b) => {
  const first = optionalDate(a.preparedOn);
  const second = optionalDate(b.preparedOn);
  if (first === null && second !== null) return 1;
  if (second === null && first !== null) return -1;
  return compare(first, second) || compare(a.id, b.id);
});
const portions = meal => {
  const small = requireCount(meal.small ?? 0);
  return { medium: requireCount(requireCount(meal.portions) - small), small };
};
const sameCounts = (a, b) => a.medium === b.medium && a.small === b.small;
const metadata = meal => {
  const recipe = { ...meal };
  for (const field of ['portions', 'small', 'date', 'frozenOn', 'location', 'box']) delete recipe[field];
  return recipe;
};

export function localCookedSnapshot(data) {
  const recipeIds = new Set((data.recipes ?? []).map(recipe => recipe.id));
  if (!recipeIds.size) return data;
  return { ...data, freezerMeals: data.freezerMeals.filter(meal => !recipeIds.has(meal.id)) };
}

export function projectLocalCookedMeals(snapshot) {
  if (!(snapshot.recipes ?? []).length && !(snapshot.cookedBatches ?? []).length) return snapshot;
  const recipeIds = new Set(snapshot.recipes.map(recipe => recipe.id));
  if (recipeIds.size !== snapshot.recipes.length || snapshot.freezerMeals.some(meal => recipeIds.has(meal.id))) {
    throw new Error('Duplicate local recipe identity');
  }
  if ((snapshot.cookedBatches ?? []).some(batch => !recipeIds.has(batch.recipeId))) {
    throw new Error('Unknown local recipe for batch');
  }
  const views = snapshot.recipes.map(recipe => {
    const batches = batchList(snapshot, recipe.id);
    const quantity = counts(batches);
    const oldest = ordered(active(batches))[0] ?? ordered(batches).at(-1);
    return { ...structuredClone(recipe), portions: requireCount(quantity.medium + quantity.small), small: quantity.small,
      date: oldest?.preparedOn ?? '', location: oldest?.location ?? '', box: oldest?.box ?? '' };
  });
  return { ...snapshot, freezerMeals: [...snapshot.freezerMeals, ...views] };
}

export function appendLocalCookingBatch(data, meal, medium, small, date) {
  requireCount(medium);
  requireCount(small);
  if (!requireCount(medium + small)) return;
  if (!optionalDate(date)) throw new Error('Missing preparation date');
  data.recipes ??= [];
  data.cookedBatches ??= [];
  if (!data.recipes.some(recipe => recipe.id === meal.id)) {
    const converted = convertLegacyMeal(meal, 'cooked-batch:legacy:' + meal.id);
    data.recipes.push(converted.recipe);
    if (converted.batch) data.cookedBatches = appendCookedBatch(data.cookedBatches, converted.batch);
  }
  data.cookedBatches = appendCookedBatch(data.cookedBatches, {
    id: 'cooked-batch:' + crypto.randomUUID(), recipeId: meal.id, medium, small,
    preparedOn: date, frozenOn: date, location: meal.location, box: meal.box ?? ''
  });
  const quantity = counts(batchList(data, meal.id));
  meal.portions = requireCount(quantity.medium + quantity.small);
  meal.small = quantity.small;
}

function reconcileQuantities(batches, recipeId, desired) {
  const current = counts(batches);
  const available = active(batches);
  const addition = desired.medium > current.medium || desired.small > current.small;
  if (addition && available.length !== 1) throw new Error('Portionen können hier nur bei genau einer aktiven Charge korrigiert werden.');
  for (const [field, size] of [['medium', 'M'], ['small', 'S']]) {
    let delta = desired[field] - current[field];
    if (delta < 0) {
      for (const selected of selectCookedBatches(batches, recipeId, size)) {
        const batch = batches.find(item => item.id === selected.batchId);
        const take = Math.min(-delta, batch[field]);
        batch[field] -= take;
        delta += take;
        if (!delta) break;
      }
      if (delta) throw new Error('Insufficient batch quantities');
    } else if (delta > 0) {
      available[0][field] = requireCount(available[0][field] + delta);
    }
  }
}

// Reconcile legacy local UI edits against the canonical batches in the same
// draft transaction. Ambiguous changes are rejected, never spread over lots.
export function reconcileLocalCookedMeals(previous, draft) {
  if (!(draft.recipes ?? []).length && !(previous.recipes ?? []).length) return draft;
  const priorIds = new Set((previous.recipes ?? []).map(recipe => recipe.id));
  for (const recipe of [...draft.recipes]) {
    const meal = draft.freezerMeals.find(item => item.id === recipe.id);
    const old = previous.freezerMeals.find(item => item.id === recipe.id);
    const batches = batchList(draft, recipe.id);
    const oldBatches = batchList(previous, recipe.id);
    const reserved = (draft.plan ?? []).filter(plan => !plan.done && plan.mealId === recipe.id)
      .reduce((sum, plan) => requireCount(sum + requireCount(plan.portions)), 0);
    if (!meal) {
      if (reserved || (draft.cooks ?? []).some(cook => cook.mealId === recipe.id)) {
        throw new Error('Das Rezept ist noch eingeplant.');
      }
      draft.recipes = draft.recipes.filter(item => item.id !== recipe.id);
      draft.cookedBatches = draft.cookedBatches.filter(batch => batch.recipeId !== recipe.id);
      continue;
    }
    const desired = portions(meal);
    if (priorIds.has(recipe.id)) {
      if (!old) throw new Error('Missing local recipe view');
      if (meal.portions < old.portions && meal.portions < reserved) {
        throw new Error('Die Portionen sind bereits eingeplant.');
      }
      if (JSON.stringify(batches) === JSON.stringify(oldBatches)) {
        const storageChanged = ['date', 'location', 'box'].some(field => meal[field] !== old[field]);
        if (storageChanged) {
          const available = active(batches);
          if (available.length !== 1) throw new Error('Datum und Lagerort können hier nur bei genau einer aktiven Charge geändert werden.');
          const batch = available[0];
          batch.preparedOn = optionalDate(meal.date);
          if (batch.frozenOn && batch.preparedOn && batch.frozenOn < batch.preparedOn) {
            throw new Error('Das Zubereitungsdatum liegt nach dem Einfrierdatum.');
          }
          batch.location = meal.location || null;
          batch.box = meal.box ?? '';
        }
        if (!sameCounts(counts(batches), desired)) reconcileQuantities(batches, recipe.id, desired);
      }
    }
    if (!sameCounts(counts(batches), desired)) throw new Error('Local meal and batch quantities differ');
    draft.recipes[draft.recipes.findIndex(item => item.id === recipe.id)] = metadata(meal);
  }
  return projectLocalCookedMeals(localCookedSnapshot(draft));
}
