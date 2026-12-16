import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  readMealLocations, mealLocationKey, transferMealPortions, consumeMealPortions, addMealLocations
} from '../../src/features/freezer/mealLocationRules.js';

const large = { location: 'Large freezer', box: 'freezer-box:large' };
const small = { location: 'Small freezer', box: 'freezer-box:small' };
const third = { location: 'Small freezer', box: 'freezer-box:third' };
const base = () => ({ id: 'meal-1', name: 'Fictional stew', date: '2026-01-01',
  portions: 10, small: 2, ...large, photoPath: 'photo.jpg', pdfPath: 'recipe.pdf',
  recipeText: 'Recipe', ingredients: [{ name: 'Beans', qty: 1 }] });
const split = () => transferMealPortions(base(), large, small, { medium: 1, small: 1 });
const preferred = [{ preferred: true, compartments: [{ id: small.box }, { id: third.box }] }];

test('FREEZER-01: legacy meals and empty recipes remain readable without migration', () => {
  const meal = base();
  assert.deepEqual(readMealLocations(meal), [{ ...large, medium: 8, small: 2 }]);
  assert.deepEqual(readMealLocations({ ...meal, portions: 0, small: 0 }), []);
  assert.deepEqual(readMealLocations({ portions: 1, location: 'Legacy', box: 'Box 2' }),
    [{ location: 'Legacy', box: 'Box 2', medium: 1, small: 0 }]);
  assert.equal(mealLocationKey(large), mealLocationKey({ ...large, location: 'Renamed' }));
  assert.notEqual(mealLocationKey({ location: 'A', box: 'Box 1' }),
    mealLocationKey({ location: 'B', box: 'Box 1' }));
});

test('FREEZER-01: split preserves totals, recipe, attachments and original record', () => {
  const original = base();
  const snapshot = structuredClone(original);
  const moved = transferMealPortions(original, large, small, { medium: 2, small: 0 });
  assert.deepEqual(readMealLocations(moved), [
    { ...large, medium: 6, small: 2 }, { ...small, medium: 2, small: 0 }
  ]);
  const { portionLocations, ...unchanged } = moved;
  assert.equal(portionLocations.length, 2);
  assert.deepEqual(unchanged, snapshot);
  assert.deepEqual(original, snapshot);
});

test('FREEZER-01: transfer into an existing location merges quantities without duplication', () => {
  const moved = transferMealPortions(split(), large, { ...small, location: 'Renamed' }, { medium: 2, small: 1 });
  assert.deepEqual(readMealLocations(moved), [
    { ...large, medium: 5, small: 0 }, { ...small, location: 'Renamed', medium: 3, small: 2 }
  ]);
  assert.equal(moved.portions, 10);
  assert.equal(moved.small, 2);
});

test('FREEZER-01: moving all remaining portions collapses to a single legacy-compatible record', () => {
  const moved = transferMealPortions(split(), large, small, { medium: 7, small: 1 });
  assert.deepEqual(moved, { ...base(), ...small });
  assert.deepEqual(transferMealPortions(base(), large, small, { medium: 8, small: 2 }),
    { ...base(), ...small });
});

test('FREEZER-01: a transfer can start from an explicitly unassigned legacy location', () => {
  const legacy = { location: 'Unknown', box: 'Box 4' };
  const meal = { ...base(), ...legacy };
  const moved = transferMealPortions(meal, legacy, small, { medium: 1, small: 0 });
  assert.deepEqual(readMealLocations(moved), [
    { ...legacy, medium: 7, small: 2 }, { ...small, medium: 1, small: 0 }
  ]);
});

test('FREEZER-01: invalid quantities, missing source and same destination are rejected without changes', () => {
  const meal = split();
  const snapshot = structuredClone(meal);
  for (const quantities of [{ medium: 0, small: 0 }, { medium: -1, small: 1 },
    { medium: 1.5, small: 0 }, { medium: 8, small: 0 }, { medium: 0, small: 2 },
    { medium: NaN, small: 0 }, { medium: '1', small: 0 }]) {
    assert.throws(() => transferMealPortions(meal, large, small, quantities));
  }
  assert.throws(() => transferMealPortions(meal, third, small, { medium: 1, small: 0 }));
  assert.throws(() => transferMealPortions(meal, large, { ...large, location: 'Renamed' }, { medium: 1, small: 0 }));
  assert.deepEqual(meal, snapshot);
});

test('FREEZER-01: invalid explicit distributions are rejected instead of hiding food', () => {
  const meal = split();
  for (const invalid of [{ ...meal, portions: 11 }, { ...meal, small: 0 },
    { ...meal, ...small }, { ...meal, portionLocations: [] },
    { ...meal, portionLocations: [meal.portionLocations[0], meal.portionLocations[0]] },
    { ...meal, portionLocations: [...meal.portionLocations, { ...third, medium: 0, small: 0 }] }]) {
    assert.throws(() => readMealLocations(invalid));
  }
});

test('FREEZER-01: automatic consumption exhausts the preferred freezer first', () => {
  const meal = split();
  const result = consumeMealPortions(meal, 2, preferred);
  assert.deepEqual(result.meal, { ...base(), portions: 8, small: 1 });
  assert.deepEqual(result.deducted, [{ ...small, medium: 1, small: 0 }, { ...small, medium: 0, small: 1 }]);
  assert.equal(result.shortfall, 0);
  assert.equal(meal.portions, 10);
});

test('FREEZER-01: consumption falls back to other locations after exhausting the preferred freezer', () => {
  const result = consumeMealPortions(split(), 3, preferred);
  assert.equal(result.meal.portions, 7);
  assert.equal(result.meal.small, 1);
  assert.deepEqual(result.deducted.at(-1), { ...large, medium: 1, small: 0 });
  assert.equal(result.shortfall, 0);
});

test('FREEZER-01: without preference, M portions are used before S across all locations', () => {
  const meal = transferMealPortions(base(), large, small, { medium: 8, small: 0 });
  const result = consumeMealPortions(meal, 2);
  assert.deepEqual(result.deducted, [{ ...small, medium: 2, small: 0 }]);
  assert.equal(result.meal.small, 2);
  assert.equal(result.meal.portions, 8);
});

test('FREEZER-01: explicit portion size and insufficient stock are handled without negative totals', () => {
  const result = consumeMealPortions(split(), 4, preferred, 'S');
  assert.equal(result.meal.portions, 8);
  assert.equal(result.meal.small, 0);
  assert.equal(result.shortfall, 2);
  assert.deepEqual(result.deducted, [{ ...small, medium: 0, small: 1 }, { ...large, medium: 0, small: 1 }]);
  const empty = consumeMealPortions(split(), 12, preferred);
  assert.equal(empty.meal.portions, 0);
  assert.equal(empty.meal.small, 0);
  assert.equal(empty.shortfall, 2);
  assert.equal('portionLocations' in empty.meal, false);
  assert.equal(empty.meal.photoPath, base().photoPath);
});

test('FREEZER-01: repeated moves across three locations conserve each portion size', () => {
  let meal = base();
  const addresses = [large, small, third];
  for (let i = 0; i < 120; i++) {
    const locations = readMealLocations(meal);
    const from = locations[i % locations.length];
    const to = addresses.find(entry => mealLocationKey(entry) !== mealLocationKey(from) &&
      mealLocationKey(entry) === mealLocationKey(addresses[(i + 1) % addresses.length])) ??
      addresses.find(entry => mealLocationKey(entry) !== mealLocationKey(from));
    meal = transferMealPortions(meal, from, to,
      { medium: from.medium > 0 ? 1 : 0, small: from.medium > 0 ? 0 : 1 });
    const next = readMealLocations(meal);
    assert.equal(next.reduce((sum, entry) => sum + entry.medium, 0), 8);
    assert.equal(next.reduce((sum, entry) => sum + entry.small, 0), 2);
    assert.equal(new Set(next.map(mealLocationKey)).size, next.length);
  }
});

test('BUG-149: newly frozen portions use the selected freezer instead of the previous location', () => {
  const empty = { ...base(), portions: 0, small: 0 };
  const snapshot = structuredClone(empty);
  const destination = { location: 'Small freezer', box: '' };
  const result = addMealLocations(empty, 3, 1, destination);
  assert.deepEqual(result, { ...empty, ...destination, portions: 4, small: 1 });
  assert.deepEqual(empty, snapshot);
});

test('BUG-149: new portions in a different freezer preserve all existing allocations', () => {
  const meal = base();
  const destination = { location: 'Small freezer', box: '' };
  const result = addMealLocations(meal, 2, 1, destination);
  assert.deepEqual(readMealLocations(result), [
    { ...large, medium: 8, small: 2 },
    { ...destination, medium: 2, small: 1 }
  ]);
  assert.equal(result.portions, 13);
  assert.equal(result.small, 3);
  assert.deepEqual(meal, base());
});

test('BUG-149: adding to an existing selected address merges without duplicate allocations', () => {
  const destination = { location: 'Small freezer', box: '' };
  const first = addMealLocations(base(), 2, 1, destination);
  const result = addMealLocations(first, 1, 2, destination);
  assert.deepEqual(readMealLocations(result), [
    { ...large, medium: 8, small: 2 },
    { ...destination, medium: 3, small: 3 }
  ]);
  assert.equal(result.portions, 16);
  assert.equal(result.small, 5);
});

test('BUG-149: zero additions do not move existing portions or an empty recipe', () => {
  const destination = { location: 'Small freezer', box: '' };
  const meal = split();
  const empty = { ...base(), portions: 0, small: 0 };
  assert.deepEqual(addMealLocations(meal, 0, 0, destination), meal);
  assert.deepEqual(addMealLocations(empty, 0, 0, destination), empty);
});

test('BUG-149: callers without a destination retain primary-location behavior', () => {
  const result = addMealLocations(base(), 2, 1);
  assert.deepEqual(result, { ...base(), portions: 13, small: 3 });
});
