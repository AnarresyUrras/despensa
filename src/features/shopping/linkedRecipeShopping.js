import { selectResolvedStock } from '../../domain/normalizedHousehold.js';
import { recipeAvailability } from '../recipes/recipeAvailability.js';
import { allocateRecipeShoppingSources } from '../recipes/recipeRecommendations.js';
import { recipeServingCount } from '../recipes/recipeDetails.js';
import { normalizePackageMetadata } from '../inventory/stockPackageRules.js';
import { normalizeIngredientName } from '../recipes/ingredientMatching.js';

export const linkedPrefix = 'physical-manual:linked:';
export const shoppingIngredientId = (ingredient, index) => ingredient?.shoppingIngredientId || 'legacy:' + index;
export const sourceIdForCook = cook => 'cook:' + (cook.instanceId ?? cook.id);
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])) : value;
const equal = (a,b) => JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const sorted = rows => [...(rows ?? [])].sort((a,b) => compare(a.id,b.id));
export const linkedShoppingId = (recipeId, sourceId, ingredientId) => linkedPrefix + JSON.stringify([recipeId, sourceId, ingredientId]);
export const isLinkedShoppingRow = row => row?.id?.startsWith(linkedPrefix) && row.recipeLink &&
  row.id === linkedShoppingId(row.recipeLink.recipeId, row.recipeLink.sourceId, row.recipeLink.ingredientId) &&
  row.done === false && ['g','ml','Stk'].includes(row.unit) && Number.isFinite(row.qty) && row.qty > 0;

// Exact immutable snapshots, not UI projections. A concurrent stock, recipe,
// cooking-slot or linked-shopping change invalidates the client's calculation.
export const linkedShoppingScope = data => ({
  meal: sorted(data.freezerMeals), stock: sorted(data.stock), product: sorted(data.products),
  cook: sorted(data.cooks), shopping: sorted(data.shopping)
});

export function linkedShoppingRows(data) {
  const meals = data.freezerMeals || [];
  const stock = data.storageVersion === 2 ? selectResolvedStock(data) : data.stock || [];
  const slots = [...(data.cooks || [])].sort((a,b)=>a.slot-b.slot || compare(a.id,b.id));
  const sources = [];
  // Keep the reservation order even for cooking slots not explicitly linked
  // to shopping. Only an activated intent emits a line.
  for (const cook of slots) {
    const meal = meals.find(item => item.id === cook.mealId);
    if (!meal) continue;
    const sourceId = sourceIdForCook(cook);
    const intent = (meal.shoppingIntents || []).find(item => item.id === sourceId);
    sources.push({ meal, intent });
  }
  for (const meal of sorted(meals)) {
    for (const intent of sorted(meal.shoppingIntents)) {
      if (intent.id.startsWith('cook:')) continue;
      sources.push({ meal, intent });
    }
  }
  const availability = allocateRecipeShoppingSources(sources.map(({meal,intent})=>({meal,targetServings:intent?.targetServings,reservationOnly:!intent})),stock,meals);
  const coverage = new Map();
  for (const item of data.shopping || []) {
    if (item.done || item.auto || item.stockId || item.productId || item.recipeLink) continue;
    const pack = normalizePackageMetadata({packSize:item.qty,packUnit:item.unit});
    if (pack.packSize===null) continue;
    const key=JSON.stringify([normalizeIngredientName(item.name),pack.packUnit]);
    coverage.set(key,(coverage.get(key)||0)+pack.packSize);
  }
  const rows = [];
  for (const [sourceIndex,{ meal, intent }] of sources.entries()) {
    for (const [index, ingredient] of (meal.recipeIngredients || []).entries()) {
      const row = availability[sourceIndex][index];
      if (!intent || row.status !== 'short' || !row.unit || !row.missing) continue;
      const ingredientId = shoppingIngredientId(ingredient,index);
      if (intent.omit?.includes(ingredientId)) continue;
      const key=JSON.stringify([normalizeIngredientName(row.name),row.unit]);
      const credited=Math.min(row.missing,coverage.get(key)||0);
      coverage.set(key,(coverage.get(key)||0)-credited);
      const qty=row.missing-credited;
      if (qty<=0) continue;
      const recipeLink = { recipeId: meal.id, sourceId: intent.id, ingredientId, targetServings: intent.targetServings ?? meal.recipeServings ?? null, recipeName: meal.name };
      rows.push({ id: linkedShoppingId(meal.id,intent.id,ingredientId), name: row.name.trim(),
        unit: row.unit, qty, done: false, recipeLink });
    }
  }
  return rows;
}

// Compare only linked rows; unrelated manual and historical snapshots never
// participate in this replacement. Keep old source-less physical rows intact.
export function linkedShoppingChanges(data, nextMeals) {
  const before = new Map((data.shopping || []).filter(isLinkedShoppingRow).map(row => [row.id,row]));
  const next = new Map(linkedShoppingRows({ ...data, freezerMeals: nextMeals }).map(row => [row.id,row]));
  return [...new Set([...before.keys(),...next.keys()])].sort(compare).flatMap(id => {
    const expected = before.get(id) || null, row = next.get(id) || null;
    if (expected && row) {
      const {cartChecked: _checked,...original} = expected;
      const link = row.recipeLink;
      const ingredientOf = meals => meals.find(m=>m.id===link.recipeId)?.recipeIngredients?.find((ingredient,index)=>shoppingIngredientId(ingredient,index)===link.ingredientId);
      if (equal(original,row) && equal(ingredientOf(data.freezerMeals),ingredientOf(nextMeals))) return [];
      // Even if our snapshot is unchecked, another household member may
      // check while we save. Send an explicit reset on ingredient changes.
      return [{ id, expected, next: row }];
    }
    return equal(expected,row) ? [] : [{ id, expected, next: row }];
  });
}

export function withIntent(meal, intent) {
  const intents = (meal.shoppingIntents || []).filter(item => item.id !== intent.id);
  return { ...meal, recipeIngredients:(meal.recipeIngredients || []).map((ingredient,index)=>({ ...ingredient, shoppingIngredientId:shoppingIngredientId(ingredient,index) })), shoppingIntents: [...intents,intent].sort((a,b)=>compare(a.id,b.id)) };
}

export function recommendationIntentPlan(data, mealId, servings, stop = false) {
  const meal = data.freezerMeals.find(item => item.id === mealId);
  if (!meal) return null;
  const targetServings = recipeServingCount(servings);
  const previous = meal.shoppingIntents?.find(intent=>intent.id==='recommendation');
  const next = stop ? {...meal, shoppingIntents:(meal.shoppingIntents||[]).filter(intent=>intent.id!=='recommendation')} : withIntent(meal,{ id:'recommendation', targetServings,
    ...(previous?.targetServings===targetServings && previous.omit?.length ? {omit:previous.omit} : {}) });
  const nextMeals = data.freezerMeals.map(item => item.id === mealId ? next : item);
  return { recipes: [{ id: mealId, expected: meal, intents: next.shoppingIntents, ingredients:next.recipeIngredients }],
    scope: linkedShoppingScope(data), shopping: linkedShoppingChanges(data,nextMeals) };
}

export function plannedIntentsPlan(data, selectedKeys, trackSlots = []) {
  const selected = new Set(selectedKeys);
  const slots = [...(data.cooks || [])].sort((a,b)=>a.slot-b.slot);
  const meals = slots.map(cook=>data.freezerMeals.find(meal=>meal.id===cook.mealId)).filter(Boolean);
  const stock = data.storageVersion === 2 ? selectResolvedStock(data) : data.stock || [];
  const rows = recipeAvailability(meals, stock, data.freezerMeals);
  let offset = 0;
  const replacements = new Map();
  for (const cook of slots) {
    const meal = data.freezerMeals.find(item=>item.id===cook.mealId);
    if (!meal) continue;
    const selectedIds = [], omit = [];
    for (const [index, ingredient] of (meal.recipeIngredients || []).entries()) {
      const row = rows[offset++];
      if (row.status !== 'short') continue;
      const ingredientId = shoppingIngredientId(ingredient,index);
      if (selected.has(JSON.stringify([normalizeIngredientName(row.name),row.unit]))) selectedIds.push(ingredientId);
      else omit.push(ingredientId);
    }
    if (!selectedIds.length && !trackSlots.includes(cook.slot)) continue;
    const next = withIntent(replacements.get(meal.id) || meal, { id: sourceIdForCook(cook), targetServings:null, ...(omit.length && !trackSlots.includes(cook.slot) ? { omit } : {}) });
    replacements.set(meal.id,next);
  }
  if (!replacements.size) return null;
  return { recipes: [...replacements].map(([id,next])=>({id,expected:data.freezerMeals.find(meal=>meal.id===id),intents:next.shoppingIntents,ingredients:next.recipeIngredients})),
    scope:linkedShoppingScope(data), shopping:linkedShoppingChanges(data,data.freezerMeals.map(meal=>replacements.get(meal.id)||meal)) };
}

// Only edits affecting ingredient amounts/identities/servings or a recipe
// removal recompute. Notes, images and ordinary stock churn are not new intent.
export function linkedShoppingForRecipeEdit(data, original, changes) {
  if (!(original.shoppingIntents || []).length) return null;
  if (changes !== null && !['recipeIngredients','recipeServings'].some(key => Object.hasOwn(changes,key) &&
    !equal(changes[key],original[key]))) return null;
  // A cost-only preference has no culinary effect. The RPC still checks
  // the exact linked snapshot, but must preserve omissions and cart checks.
  const withoutCost = ingredients => ingredients?.map(({ignoreCost:_ignored,...ingredient})=>ingredient);
  if (changes !== null && Object.hasOwn(changes,'recipeIngredients') &&
      equal(withoutCost(original.recipeIngredients),withoutCost(changes.recipeIngredients)) &&
      (!Object.hasOwn(changes,'recipeServings') || equal(original.recipeServings,changes.recipeServings))) {
    return {scope:linkedShoppingScope(data), shopping:[], intents:original.shoppingIntents};
  }
  const next = changes === null ? null : { ...original,...changes,
    shoppingIntents:original.shoppingIntents.map(({omit:_omit,...intent})=>intent) };
  const nextMeals = data.freezerMeals.flatMap(meal=>meal.id===original.id ? next ? [next] : [] : [meal]);
  return { scope: linkedShoppingScope(data), shopping: linkedShoppingChanges(data,nextMeals),
    ...(next ? {intents:next.shoppingIntents} : {}) };
}
