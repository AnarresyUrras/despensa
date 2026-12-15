import { describe, test } from 'vitest';
import assert from 'node:assert/strict';
import {
  getCookingRecipe, createCookingSession, restoreCookingSession,
  goToStep, moveStep, toggleStep, toggleIngredient, changeServings,
  getIngredientQuantity
} from '../../src/features/cooking-mode/cookingSession.js';

const meal = {
  id: 'fictional-recipe', name: 'Fictional soup', portions: 9, small: 2,
  recipeText: 'Prepare the vegetables. Cook until tender.',
  recipeSteps: ['Chop vegetables', 'Simmer', 'Serve'], recipeServings: 4,
  ingredients: [
    { stockId: 'rice', name: 'Rice', qty: 2 },
    { stockId: '', name: 'Salt', qty: 'to taste' },
    { stockId: '', name: 'Herbs' }
  ]
};
const recipe = () => getCookingRecipe(meal);

describe('COOK-01: recipe presentation', () => {
  test('uses explicit steps and keeps original text and ingredient data', () => {
    const view = recipe();
    assert.deepEqual(view.steps, meal.recipeSteps);
    assert.equal(view.text, meal.recipeText);
    assert.equal(view.baseServings, 4);
    assert.equal(view.ingredients[0].stockId, 'rice');
    assert.equal(view.ingredients[0].quantity, 2);
    assert.equal(view.ingredients[1].quantity, 'to taste');
    assert.equal(view.ingredients[2].quantity, null);
  });

  test('does not interpret legacy text or frozen portions as structured recipe metadata', () => {
    const view = getCookingRecipe({ id: 'legacy', portions: 12, small: 3,
      recipeText: '1. Chop.\n\nNotes: season to taste.' });
    assert.deepEqual(view.steps, []);
    assert.equal(view.text, '1. Chop.\n\nNotes: season to taste.');
    assert.equal(view.baseServings, null);
    assert.equal(createCookingSession(view).currentStep, null);
  });

  test('keeps PDF, photo and link references for attachment-only recipes', () => {
    const view = getCookingRecipe({ id: 'attachment', pdfPath: 'fictional.pdf',
      photoPath: 'fictional.png', recipeUrl: 'https://example.invalid/recipe' });
    assert.deepEqual(view.steps, []);
    assert.equal(view.pdfPath, 'fictional.pdf');
    assert.equal(view.photoPath, 'fictional.png');
    assert.equal(view.recipeUrl, 'https://example.invalid/recipe');
  });

  test('does not silently drop unsupported structured instructions', () => {
    const view = getCookingRecipe({ ...meal, recipeSteps: ['First', { text: 'Second' }] });
    assert.deepEqual(view.steps, []);
    assert.equal(view.text, meal.recipeText);
  });

  test('rejects invalid serving counts and preserves unsupported quantities', () => {
    for (const recipeServings of [0, -2, Infinity, NaN, 1.5, '4', null]) {
      assert.equal(getCookingRecipe({ ...meal, recipeServings }).baseServings, null);
    }
    const view = getCookingRecipe({ ...meal, ingredients: [
      { name: 'A', qty: Infinity }, { name: 'B', qty: '1–2' },
      { name: 'C', qty: -1 }, { name: 'D', qty: 0.5, unit: 'g' }
    ] });
    assert.deepEqual(view.ingredients.map(i => i.quantity), [null, '1–2', null, 0.5]);
    assert.equal(view.ingredients[3].unit, 'g');
  });
});

describe('COOK-01: cooking progress', () => {
  test('starts with no checks and the first step, independently of freezer stock', () => {
    const state = createCookingSession(recipe());
    assert.equal(state.currentStep, 0);
    assert.equal(state.servings, 4);
    assert.deepEqual(state.completedSteps, []);
    assert.deepEqual(state.checkedIngredients, []);
  });

  test('moves in both directions, clamps boundaries and does not complete steps implicitly', () => {
    const view = recipe();
    let state = createCookingSession(view);
    state = moveStep(view, state, -1);
    assert.equal(state.currentStep, 0);
    state = moveStep(view, state, 1);
    assert.equal(state.currentStep, 1);
    state = goToStep(view, state, 2);
    assert.equal(moveStep(view, state, 1).currentStep, 2);
    assert.equal(moveStep(view, state, -1).currentStep, 1);
    assert.deepEqual(state.completedSteps, []);
  });

  test('ignores invalid step selections and movement directions', () => {
    const view = recipe();
    const state = createCookingSession(view);
    for (const index of [-1, 3, 0.5, NaN, '1']) {
      assert.deepEqual(goToStep(view, state, index), state);
      assert.deepEqual(toggleStep(view, state, index), state);
    }
    assert.deepEqual(moveStep(view, state, 10), state);
  });

  test('toggles steps and ingredients independently, without mutating earlier state', () => {
    const view = recipe();
    const original = createCookingSession(view);
    const checked = toggleIngredient(view, toggleStep(view, original, 1), 0);
    assert.deepEqual(checked.completedSteps, [1]);
    assert.deepEqual(checked.checkedIngredients, [0]);
    assert.deepEqual(original.completedSteps, []);
    assert.deepEqual(original.checkedIngredients, []);
    assert.deepEqual(toggleStep(view, checked, 1).completedSteps, []);
    assert.deepEqual(toggleIngredient(view, checked, 0).checkedIngredients, []);
    assert.deepEqual(toggleIngredient(view, checked, 3), checked);
  });

  test('does not invent a current step for an unstructured recipe', () => {
    const view = getCookingRecipe({ id: 'legacy', recipeText: 'A single note' });
    const state = createCookingSession(view);
    assert.deepEqual(moveStep(view, state, 1), state);
    assert.deepEqual(goToStep(view, state, 0), state);
    assert.deepEqual(toggleStep(view, state, 0), state);
  });

  test('round-trips saved progress and allows a fresh restart', () => {
    const view = recipe();
    let state = createCookingSession(view);
    state = toggleIngredient(view, toggleStep(view, goToStep(view, state, 2), 0), 1);
    state = changeServings(view, state, 8);
    assert.deepEqual(restoreCookingSession(view, JSON.parse(JSON.stringify(state))), state);
    assert.deepEqual(createCookingSession(view).completedSteps, []);
    assert.equal(createCookingSession(view).servings, 4);
  });

  test('validates malformed restored progress and removes duplicate or invalid indices', () => {
    const view = recipe();
    const saved = { ...createCookingSession(view), currentStep: 99,
      completedSteps: [2, 2, -1, 1, '0', 3], checkedIngredients: [1, null, 1, 2], servings: -5 };
    const restored = restoreCookingSession(view, saved);
    assert.equal(restored.currentStep, 0);
    assert.deepEqual(restored.completedSteps, [1, 2]);
    assert.deepEqual(restored.checkedIngredients, [1, 2]);
    assert.equal(restored.servings, 4);
    assert.deepEqual(restoreCookingSession(view, null), createCookingSession(view));
  });

  test('does not restore progress for a different recipe or changed instruction/ingredient content', () => {
    const view = recipe();
    const state = toggleStep(view, createCookingSession(view), 0);
    for (const changed of [getCookingRecipe({ ...meal, id: 'other' }),
      getCookingRecipe({ ...meal, recipeSteps: ['Changed'] }),
      getCookingRecipe({ ...meal, ingredients: [] }),
      getCookingRecipe({ ...meal, recipeServings: 6 })]) {
      assert.deepEqual(restoreCookingSession(changed, state), createCookingSession(changed));
    }
    const stockChanged = getCookingRecipe({ ...meal, portions: 0, small: 0 });
    assert.deepEqual(restoreCookingSession(stockChanged, state), state);
  });

  test('scales only supported culinary quantities using explicit base servings', () => {
    const view = getCookingRecipe({ ...meal, recipeIngredients: meal.ingredients });
    const state = changeServings(view, createCookingSession(view), 6);
    assert.equal(getIngredientQuantity(view, state, 0), 3);
    assert.equal(getIngredientQuantity(view, state, 1), 'to taste');
    assert.equal(getIngredientQuantity(view, state, 2), null);
    assert.equal(getIngredientQuantity(view, state, 3), null);
    assert.equal(getIngredientQuantity(view, changeServings(view, state, 4), 0), 2);
    assert.equal(meal.ingredients[0].qty, 2);
    assert.equal(meal.portions, 9);
  });

  test('does not scale legacy inventory package counts even when servings are known', () => {
    const view = recipe();
    const state = changeServings(view, createCookingSession(view), 8);
    assert.equal(getIngredientQuantity(view, state, 0), 2);
  });

  test('does not scale when base servings are unknown or invalid', () => {
    const view = getCookingRecipe({ ...meal, recipeServings: undefined });
    const state = createCookingSession(view);
    assert.deepEqual(changeServings(view, state, 10), state);
    assert.equal(getIngredientQuantity(view, state, 0), 2);
    const valid = recipe();
    const initial = createCookingSession(valid);
    for (const invalid of [0, -1, NaN, Infinity, 2.5, '8']) {
      assert.deepEqual(changeServings(valid, initial, invalid), initial);
    }
  });
});
