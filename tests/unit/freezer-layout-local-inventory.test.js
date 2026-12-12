import { test } from 'vitest';
import assert from 'node:assert/strict';
import { readMealLocations, transferMealPortions, resizeMealLocations, mealLocationKey } from '../../src/features/freezer/mealLocationRules.js';
import { takeLocalPortion, addLocalPortion } from '../../src/features/freezer/portionRules.js';
import { completeLocalPlan } from '../../src/features/meal-planning/planRules.js';
import { createCookingActions } from '../../src/features/meal-planning/cookingActions.js';
import { createRecipeActions } from '../../src/features/recipes/recipeActions.js';
import { createFreezerActions } from '../../src/features/freezer/freezerActions.js';
import { hasUnavailableFreezerAssignment } from '../../src/features/freezer/freezerLayoutRules.js';

const large = { location: 'Large freezer', box: 'freezer-box:large' };
const small = { location: 'Small freezer', box: 'freezer-box:small' };
const recipe = { id: 'm1', name: 'Fictional stew', date: '2026-01-01', portions: 10, small: 2,
  ...large, photoPath: 'photo.jpg', pdfPath: 'recipe.pdf', recipeText: 'Recipe', ingredients: [] };
const layouts = [
  { id: 'large', name: large.location, compartments: [{ id: large.box }] },
  { id: 'small', name: small.location, preferred: true, compartments: [{ id: small.box }] }
];
const split = () => transferMealPortions(recipe, large, small, { medium: 1, small: 1 });
const state = () => ({ freezerMeals: [split()], freezerLayouts: structuredClone(layouts),
  plan: [{ id: 'plan:2026-01-01', mealId: recipe.id, date: '2026-01-01', portions: 2, done: false }] });
const log = (moves = []) => (_data, item, type, qty) => moves.push({ box: item.box, type, qty });

test('FREEZER-01: completing a local plan consumes the preferred location once and keeps the recipe', () => {
  const data = state();
  const moves = [];
  completeLocalPlan(data, data.plan[0].id, log(moves));
  completeLocalPlan(data, data.plan[0].id, log(moves));
  assert.deepEqual(data.freezerMeals, [{ ...recipe, portions: 8, small: 1 }]);
  assert.equal(data.plan[0].done, true);
  assert.equal(moves.reduce((sum, move) => sum + move.qty, 0), 2);
  assert.ok(moves.every(move => move.box === small.box));
});

test('FREEZER-01: local consumption preserves explicit M/S and removes exhausted locations', () => {
  const data = state();
  const moves = [];
  takeLocalPortion(data, recipe.id, 'S', log(moves));
  assert.deepEqual(readMealLocations(data.freezerMeals[0]), [
    { ...large, medium: 7, small: 1 }, { ...small, medium: 1, small: 0 }
  ]);
  takeLocalPortion(data, recipe.id, 'M', log(moves));
  assert.deepEqual(data.freezerMeals, [{ ...recipe, portions: 8, small: 1 }]);
  assert.ok(moves.every(move => move.box === small.box));
});

test('FREEZER-01: local additions go to the primary location and keep both portion sizes', () => {
  const data = state();
  addLocalPortion(data, recipe.id, 'M', log());
  addLocalPortion(data, recipe.id, 'S', log());
  const meal = data.freezerMeals[0];
  assert.equal(meal.portions, 12);
  assert.equal(meal.small, 3);
  assert.deepEqual(readMealLocations(meal), [
    { ...large, medium: 8, small: 2 }, { ...small, medium: 1, small: 1 }
  ]);
});

test('FREEZER-01: correcting total quantities removes from preferred locations and adds to the primary location', () => {
  const meal = resizeMealLocations(split(), 9, 1, layouts);
  assert.equal(meal.portions, 10);
  assert.equal(meal.small, 1);
  assert.deepEqual(readMealLocations(meal), [
    { ...large, medium: 8, small: 1 }, { ...small, medium: 1, small: 0 }
  ]);
  assert.equal(meal.photoPath, recipe.photoPath);
  assert.equal(meal.pdfPath, recipe.pdfPath);
  const empty = resizeMealLocations(meal, 0, 0, layouts);
  assert.equal(empty.portions, 0);
  assert.equal('portionLocations' in empty, false);
});

function actions(data, supabase = null) {
  const messages = [];
  const workflows = [];
  let writes = 0;
  const freezer = createFreezerActions({ supabase, dataRef: { current: data },
    update: (mutator, done) => { writes++; mutator(data); done?.(); return true; },
    runInventoryWorkflow: (action, payload, onSuccess) => {
      workflows.push({ action, payload, onSuccess });
      return true;
    },
    setMessage: message => messages.push(message) });
  return { freezer, messages, workflows, writes: () => writes };
}

test('FREEZER-01: local transfer preserves one meal and rejects a stale source snapshot', () => {
  const data = { freezerMeals: [structuredClone(recipe)], freezerLayouts: layouts };
  const { freezer, messages, writes } = actions(data);
  const original = structuredClone(data.freezerMeals[0]);
  assert.equal(freezer.transferPortions(original, large, small, { medium: 2, small: 0 }), true);
  assert.equal(data.freezerMeals.length, 1);
  assert.equal(data.freezerMeals[0].portions, 10);
  const before = structuredClone(data);
  assert.equal(freezer.transferPortions(original, large, small, { medium: 1, small: 0 }), false);
  assert.deepEqual(data, before);
  assert.equal(writes(), 1);
  assert.match(messages[0], /geändert/);
});

test('FREEZER-01: missing destinations are rejected in local and cloud modes', () => {
  const data = { freezerMeals: [structuredClone(recipe)], freezerLayouts: layouts };
  const original = structuredClone(recipe);
  for (const supabase of [null, {}]) {
    const mode = actions(data, supabase);
    assert.equal(mode.freezer.transferPortions(original, large, { box: 'freezer-box:missing' }, { medium: 1, small: 0 }), false);
    assert.equal(mode.writes(), 0);
    assert.equal(mode.workflows.length, 0);
  }
  assert.deepEqual(data.freezerMeals, [recipe]);
});

test('FREEZER-01: cloud partial transfer sends only the atomic workflow and waits for confirmation', () => {
  const data = { freezerMeals: [structuredClone(recipe)], freezerLayouts: layouts };
  const cloud = actions(data, {});
  let confirmed = 0;
  const onSuccess = () => { confirmed++; };
  assert.equal(cloud.freezer.transferPortions(structuredClone(recipe), large, small, { medium: 2, small: 1 }, onSuccess), true);
  assert.deepEqual(cloud.workflows, [{ action: 'transfer_meal_portions', payload: {
    id: recipe.id, expectedLocations: [{ ...large, medium: 8, small: 2 }],
    source: large, destination: small, medium: 2, small: 1
  }, onSuccess }]);
  assert.equal(cloud.writes(), 0);
  assert.deepEqual(data.freezerMeals, [recipe]);
  assert.equal(confirmed, 0);
  cloud.workflows[0].onSuccess();
  assert.equal(confirmed, 1);
});

test('FREEZER-01: cloud transfer rejects stale source, excessive quantities and identical locations before dispatch', () => {
  const data = state();
  const cloud = actions(data, {});
  assert.equal(cloud.freezer.transferPortions(recipe, large, small, { medium: 1, small: 0 }), false);
  const original = structuredClone(data.freezerMeals[0]);
  assert.equal(cloud.freezer.transferPortions(original, small, large, { medium: 2, small: 0 }), false);
  assert.equal(cloud.freezer.transferPortions(original, small, small, { medium: 1, small: 0 }), false);
  assert.equal(cloud.workflows.length, 0);
  assert.equal(cloud.writes(), 0);
});

test('FREEZER-01: cloud transfer from a secondary box can merge into the primary box', () => {
  const data = state();
  const cloud = actions(data, {});
  const original = structuredClone(data.freezerMeals[0]);
  assert.equal(cloud.freezer.transferPortions(original, small, large, { medium: 1, small: 1 }), true);
  assert.deepEqual(cloud.workflows[0].payload, {
    id: recipe.id, expectedLocations: readMealLocations(original),
    source: small, destination: large, medium: 1, small: 1
  });
  assert.deepEqual(data.freezerMeals, [original]);
  assert.equal(cloud.writes(), 0);
});

test('FREEZER-01: secondary locations cannot refer to deleted compartments', () => {
  const data = state();
  assert.equal(hasUnavailableFreezerAssignment(data, data), false);
  assert.equal(hasUnavailableFreezerAssignment(data, { ...data, freezerLayouts: [layouts[0]] }), true);
});

test('FREEZER-01: merging back into one box removes the split representation', () => {
  const data = state();
  const { freezer } = actions(data);
  const original = structuredClone(data.freezerMeals[0]);
  assert.equal(freezer.transferPortions(original, small, large, { medium: 1, small: 1 }), true);
  assert.deepEqual(data.freezerMeals, [recipe]);
  assert.equal(mealLocationKey(data.freezerMeals[0]), mealLocationKey(large));
});


test('FREEZER-01: completing a local cooking slot preserves split quantities', () => {
  const data = state();
  data.cooks = [{ id: 'cook:1', slot: 1, mealId: recipe.id }];
  data.stock = [];
  const savedPrompt = globalThis.prompt;
  const answers = ['2', '1'];
  globalThis.prompt = () => answers.shift();
  try {
    const cooking = createCookingActions({ supabase: null, dataRef: { current: data },
      update: (mutator, done) => { mutator(data); done?.(); return true; },
      logMove: log(), offerMissing: () => {} });
    cooking.cookDone(1);
    assert.deepEqual(readMealLocations(data.freezerMeals[0]), [
      { ...large, medium: 9, small: 2 }, { ...small, medium: 1, small: 1 }
    ]);
    assert.equal(data.freezerMeals[0].date, recipe.date);
    assert.deepEqual(data.cooks, []);
  } finally {
    if (savedPrompt === undefined) delete globalThis.prompt;
    else globalThis.prompt = savedPrompt;
  }
});

test('FREEZER-01: editing recipe totals updates the distribution and preserves attachments', async () => {
  const data = state();
  const messages = [];
  const actions = createRecipeActions({ supabase: null, dataRef: { current: data },
    beginFileAction: () => ({}), getFileDraft: () => ({}), currentFileAction: () => true,
    finishFileAction: () => {}, fileDraftsRef: { current: new Map() }, editIngredients: [],
    update: (mutator, done) => { mutator(data); done?.(); return true; },
    setEditing: () => {}, setMessage: message => messages.push(message), logMove: log(),
    formRetry: () => undefined });
  await actions.saveMeal(recipe.id, { ...recipe, name: 'Updated stew', recipeUrl: '',
    category: '', portionsM: '7', portionsS: '1' });
  assert.deepEqual(readMealLocations(data.freezerMeals[0]), [{ ...large, medium: 7, small: 1 }]);
  assert.equal(data.freezerMeals[0].name, 'Updated stew');
  assert.equal(data.freezerMeals[0].photoPath, recipe.photoPath);
  assert.equal(data.freezerMeals[0].pdfPath, recipe.pdfPath);
  assert.deepEqual(messages, []);
});
