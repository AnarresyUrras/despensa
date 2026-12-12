import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  appendCookedBatch,
  convertLegacyMeal,
  createCookedBatch
} from '../../src/domain/cookedBatches.js';

const legacy = {
  id: 17, name: 'Fictional soup', category: 'Soup',
  portions: 3, small: 1, date: '2026-11-01',
  location: 'Freezer A', box: 'A', ingredients: [{ name: 'Rice', qty: 2 }],
  photoPath: 'fictional-household/recipes/soup.png',
  pdfPath: 'fictional-household/recipes/soup.pdf',
  recipeText: 'Fictional instructions', recipeUrl: 'https://example.test/recipe'
};

const next = {
  id: 'batch:new', recipeId: '17', medium: 3, small: 2,
  preparedOn: '2026-12-11', frozenOn: '2026-12-12', location: 'Freezer B'
};

test('converts legacy IDs, portions and metadata without mutating the source', () => {
  const original = structuredClone(legacy);
  const { recipe, batch } = convertLegacyMeal(legacy, 'batch:17');
  assert.deepEqual(recipe, {
    id: '17', name: legacy.name, category: legacy.category,
    ingredients: legacy.ingredients, photoPath: legacy.photoPath,
    pdfPath: legacy.pdfPath, recipeText: legacy.recipeText, recipeUrl: legacy.recipeUrl
  });
  assert.deepEqual(batch, {
    id: 'batch:17', recipeId: '17', medium: 2, small: 1,
    preparedOn: '2026-11-01', frozenOn: null, location: 'Freezer A', box: 'A'
  });
  recipe.ingredients[0].qty = 99;
  assert.deepEqual(legacy, original);
});

test('adds a new batch without changing the prior date or portions', () => {
  const { batch } = convertLegacyMeal(legacy, 'batch:17');
  const original = [batch];
  const result = appendCookedBatch(original, next);
  assert.equal(original.length, 1);
  assert.deepEqual(result[0], batch);
  assert.equal(result.length, 2);
  assert.equal(result.reduce((sum, item) => sum + item.medium, 0), 5);
  assert.equal(result.reduce((sum, item) => sum + item.small, 0), 3);
  assert.deepEqual(result[1], { ...next, box: '' });
});

test('retains the recipe and attachments for a zero-portion template', () => {
  const { recipe, batch } = convertLegacyMeal({ ...legacy, portions: 0, small: 0 });
  assert.equal(batch, null);
  assert.equal(recipe.photoPath, legacy.photoPath);
  assert.equal(recipe.pdfPath, legacy.pdfPath);
  assert.equal(recipe.id, '17');
  assert.equal('portions' in recipe, false);
});

test('does not invent unknown dates or storage locations', () => {
  const { batch } = convertLegacyMeal({ ...legacy, date: '', location: undefined }, 'batch:17');
  assert.equal(batch.preparedOn, null);
  assert.equal(batch.frozenOn, null);
  assert.equal(batch.location, null);
});

test('rejects invalid counts and empty new batches', () => {
  for (const medium of [-1, 0.5, NaN, Infinity, '3', Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => createCookedBatch({ ...next, medium }), RangeError);
  }
  assert.throws(() => createCookedBatch({ ...next, medium: 0, small: 0 }), RangeError);
  assert.throws(() => convertLegacyMeal({ ...legacy, small: 4 }, 'batch:17'), RangeError);
});

test('validates calendar dates without normalizing impossible dates', () => {
  for (const preparedOn of ['2026-02-29', '2026-11-31', '2026-1-01', '0000-01-01']) {
    assert.throws(() => createCookedBatch({ ...next, preparedOn }), RangeError);
  }
  assert.equal(createCookedBatch({ ...next, preparedOn: '2028-02-29' }).preparedOn, '2028-02-29');
});

test('rejects duplicate batch IDs and IDs that collide with the recipe', () => {
  const first = createCookedBatch(next);
  assert.throws(() => appendCookedBatch([first], next), RangeError);
  assert.throws(() => createCookedBatch({ ...next, id: next.recipeId }), RangeError);
  assert.throws(() => convertLegacyMeal(legacy, '17'), RangeError);
});
