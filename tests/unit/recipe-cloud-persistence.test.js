import { describe, test } from 'vitest';
import assert from 'node:assert/strict';
import { createRecipeActions } from '../../src/features/recipes/recipeActions.js';
import { inventoryEditPayload } from '../../src/services/inventoryWorkflows.js';

const legacy = { id: 'fictional-meal', name: 'Soup', date: '2026-01-01', portions: 4, small: 1,
  location: 'Freezer', box: '', category: '', recipeText: 'Keep notes', recipeUrl: '',
  photoPath: 'fixture/photo', pdfPath: 'fixture/pdf', ingredients: [{ stockId: 'rice', name: 'Rice', qty: 2 }] };
const metadata = { recipeServings: 6, recipeSteps: ['Chop', 'Cook'],
  recipeIngredients: [{ name: 'Tomatoes', qty: 500, unit: 'g' }, { name: 'Salt', qty: null, unit: '' }] };
const draft = { ...metadata, recipeServings: '6', recipeIngredients: [
  { name: 'Tomatoes', qty: '500', unit: 'g' }, { name: 'Salt', qty: '', unit: '' }
] };

function setup(original = legacy, current = original) {
  const data = { freezerMeals: [structuredClone(current)], stock: [] };
  const requests = [], messages = [], writes = [];
  const dependencies = {
    supabase: {}, dataRef: { current: data }, editing: { original: structuredClone(original) },
    beginFileAction: () => ({}), getFileDraft: () => ({ id: 'new-recipe' }),
    currentFileAction: () => true, finishFileAction: () => {}, fileDraftsRef: { current: new Map() },
    editIngredients: original.ingredients, formRetry: () => ({}), setMessage: message => messages.push(message),
    setEditing: () => {}, offerMissing: () => {},
    runInventoryWorkflow: async (action, payload) => { requests.push({ action, payload }); return true; },
    update: async mutate => { const next = structuredClone(data); mutate(next); writes.push(next); return true; },
    mealForm: { ...original, portions: '3', portionsS: '1', recipeDetails: draft }, mealIngredients: original.ingredients
  };
  const save = recipeDetails => createRecipeActions(dependencies).saveMeal(original.id,
    { ...original, portionsM: 3, portionsS: 1, recipeDetails });
  return { data, dependencies, requests, messages, writes, save };
}

describe('RECIPE-02: cloud recipe persistence', () => {
  test('legacy metadata is compared against null/empty values, not inventory quantities', () => {
    const result = inventoryEditPayload('meal', legacy, metadata);
    assert.deepEqual(result.expected, { portions: 4, small: 1, recipeServings: null, recipeSteps: [], recipeIngredients: [] });
    assert.deepEqual(result.changes, metadata);
  });

  test('clears explicit servings and preserves an already unknown serving count', () => {
    const result = inventoryEditPayload('meal', { ...legacy, ...metadata }, { recipeServings: null });
    assert.deepEqual(result.changes, { recipeServings: null });
    assert.equal(result.expected.recipeServings, 6);
    assert.deepEqual(inventoryEditPayload('meal', { ...legacy, recipeServings: null }, { recipeServings: null }).changes, {});
    assert.deepEqual(inventoryEditPayload('meal', legacy, { recipeServings: null }).changes, {});
  });

  test('sends only recipe metadata through the existing guarded edit workflow', async () => {
    const { save, requests, writes, data, messages } = setup();
    await save(draft);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].action, 'edit_inventory_item');
    assert.deepEqual(requests[0].payload.changes, metadata);
    assert.deepEqual(data.freezerMeals[0], legacy);
    assert.equal(writes.length, 0);
    assert.deepEqual(messages, []);
  });

  test('uses the editor snapshot rather than overwriting newly added remote metadata', async () => {
    const { save, requests } = setup(legacy, { ...legacy, ...metadata });
    await save({ recipeServings: '', recipeSteps: [], recipeIngredients: [] });
    assert.deepEqual(requests[0].payload.changes, {});
  });

  test('rejects invalid metadata before any cloud write', async () => {
    const { save, requests, writes, messages } = setup();
    await save({ ...draft, recipeServings: '0' });
    assert.equal(requests.length, 0);
    assert.equal(writes.length, 0);
    assert.match(messages[0], /Rezeptportionen/);
  });

  test('creates an uncooked recipe with structured data and zero physical portions', async () => {
    const { dependencies, requests, writes } = setup();
    const id = await createRecipeActions(dependencies).createRecipe({ name: 'New soup', recipeUrl: '', ingredients: [], recipeDetails: draft });
    assert.equal(id, 'new-recipe');
    assert.equal(requests.length, 0);
    const meal = writes[0].freezerMeals.at(-1);
    assert.deepEqual({ ...metadata }, Object.fromEntries(Object.keys(metadata).map(key => [key, meal[key]])));
    assert.equal(meal.portions, 0);
    assert.equal(meal.small, 0);
    assert.deepEqual(meal.ingredients, []);
  });

  test('preserves extracted recipe text and both attachments on explicit creation', async () => {
    const { dependencies, writes } = setup();
    const photo = {}, pdf = {};
    dependencies.prepareFiles = async () => ({ photoPath: 'fixture/new-photo', pdfPath: 'fixture/new-pdf' });
    await createRecipeActions(dependencies).createRecipe({ name: 'Imported soup', recipeUrl: '', photo, pdf, ingredients: [],
      recipeDetails: draft, recipeText: 'Original extracted source' });
    const meal = writes[0].freezerMeals.at(-1);
    assert.equal(meal.recipeText, 'Original extracted source');
    assert.equal(meal.photoPath, 'fixture/new-photo');
    assert.equal(meal.pdfPath, 'fixture/new-pdf');
    assert.deepEqual(meal.ingredients, []);
    assert.equal(meal.portions, 0);
  });

  test('passes culinary metadata to cooked-meal creation without changing inventory counts', async () => {
    const { dependencies, requests, writes } = setup();
    await createRecipeActions(dependencies).addMeal({ preventDefault() {} });
    assert.equal(requests[0].action, 'create_cooked_meal');
    const meal = requests[0].payload.meal;
    assert.deepEqual(meal.recipeIngredients, metadata.recipeIngredients);
    assert.deepEqual(meal.ingredients, legacy.ingredients);
    assert.equal(meal.portions, 4);
    assert.equal(writes.length, 0);
  });
});
