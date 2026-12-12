import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createRecipeActions } from '../../src/features/recipes/recipeActions.js';

function fixture() {
  const meal = {
    id: 'meal-test', name: 'Fictional stew', date: '2026-01-01',
    portions: 10, small: 2, location: 'Large', box: 'freezer-box:a',
    portionLocations: [
      { location: 'Large', box: 'freezer-box:a', medium: 6, small: 2 },
      { location: 'Small', box: 'freezer-box:b', medium: 2, small: 0 }
    ],
    category: '', recipeUrl: '', recipeText: 'Original recipe',
    photoPath: 'test/photo.png', pdfPath: 'test/recipe.pdf',
    ingredients: [{ stockId: '', name: 'Salt', qty: 1 }]
  };
  const original = structuredClone(meal);
  const data = { freezerMeals: [meal], freezerLayouts: [] };
  const form = { ...original, portionsM: '8', portionsS: '2' };
  const calls = [];
  const messages = [];
  const editingChanges = [];
  const fileDraftsRef = { current: new Map([['edit-meal-meal-test', { id: meal.id }]]) };
  const { saveMeal } = createRecipeActions({
    supabase: {}, dataRef: { current: data }, editing: { original },
    editIngredients: original.ingredients, editPhotoRemove: false, editPdfRemove: false,
    editPhotoFile: null, editPdfFile: null, fileDraftsRef,
    beginFileAction: () => ({}), getFileDraft: kind => fileDraftsRef.current.get(kind),
    currentFileAction: () => true, finishFileAction: () => {},
    setMessage: message => messages.push(message), setEditing: value => editingChanges.push(value),
    update: () => assert.fail('Cloud edit must not write through the local mutation path'),
    runInventoryWorkflow: async (...args) => { calls.push(args); return true; }
  });
  return { meal, original, form, calls, messages, editingChanges, fileDraftsRef, saveMeal };
}

test('FREEZER-01: cloud metadata edit preserves split locations and attachments', async () => {
  const f = fixture();
  assert.equal(await f.saveMeal(f.meal.id, { ...f.form, recipeText: 'Updated recipe' }), true);
  assert.equal(f.calls.length, 1);
  const [workflow, payload, onSaved] = f.calls[0];
  assert.equal(workflow, 'edit_inventory_item');
  assert.deepEqual(payload, {
    id: f.meal.id, kind: 'meal',
    expected: { portions: 10, small: 2, recipeText: 'Original recipe' },
    changes: { recipeText: 'Updated recipe' }
  });
  assert.deepEqual(f.meal, f.original);
  assert.deepEqual(f.messages, []);
  assert.deepEqual(f.editingChanges, []);
  assert.equal(f.fileDraftsRef.current.size, 1);
  onSaved();
  assert.deepEqual(f.editingChanges, [null]);
  assert.equal(f.fileDraftsRef.current.size, 0);
});

test('FREEZER-01: cloud quantity correction delegates distribution resizing to the server', async () => {
  const f = fixture();
  assert.equal(await f.saveMeal(f.meal.id, { ...f.form, portionsM: '7', portionsS: '1' }), true);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.calls[0].slice(0, 2), ['edit_inventory_item', {
    id: f.meal.id, kind: 'meal', expected: { portions: 10, small: 2 },
    changes: { portions: 8, small: 1 }
  }]);
  assert.deepEqual(f.meal, f.original);
  assert.deepEqual(f.messages, []);
});

test('FREEZER-01: cloud general editor cannot move a split meal to another location', async () => {
  const f = fixture();
  assert.equal(await f.saveMeal(f.meal.id, { ...f.form, location: 'Legacy', box: '' }), false);
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.messages, ['Bitte verschiebe Portionen unter Lagerorte.']);
  assert.deepEqual(f.meal, f.original);
});
