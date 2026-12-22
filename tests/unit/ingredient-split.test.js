import { expect, test } from 'vitest';
import { allocateIngredient } from '../../src/features/recipes/recipeStockAssignment.js';
import { recipeAvailability } from '../../src/features/recipes/recipeAvailability.js';

const ingredient = { name: 'Mix', qty: '0,8', unit: 'kg' };
const pantry = { id: 'a', name: 'First', packUnit: 'g', packSize: 300, closed: 2, opened: 0 };
const freezer = { ...pantry, id: 'b', name: 'Second', packSize: 500, closed: 1 };
const first = { stockId: 'a', qty: 300 };
const second = { stockId: 'b', qty: 500 };

test('partial coverage retains the missing amount and clears stale references', () => {
  const recipeIngredients = allocateIngredient({ ...ingredient, stockId: 'old', reuseMapping: true }, [first], [pantry]);
  expect(recipeIngredients[1]).toEqual({ name: 'Mix', qty: 500, unit: 'g' });
  expect(recipeAvailability([{ recipeIngredients }], [pantry]).map(r => r.missing)).toEqual([0, 500]);
});

test('rejects duplicate, excessive, fractional package, incompatible or stale selections', () => {
  for (const draft of [[first, first], [{ ...first, qty: 600 }, second], [{ ...first, qty: 150 }], []]) {
    expect(() => allocateIngredient(ingredient, draft, [pantry, freezer])).toThrow(RangeError);
  }
  for (const change of [{ packUnit: 'ml' }, { closed: 0 }, { id: 'missing' }]) {
    expect(() => allocateIngredient(ingredient, [first], [{ ...pantry, ...change }])).toThrow(RangeError);
  }
});
