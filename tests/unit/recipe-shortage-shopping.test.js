import { test, expect } from 'vitest';
import { addPlannedShortages, shortageKey } from '../../src/features/shopping/recipeShortageShopping.js';

const meal = { id: 'm1', name: 'Rice', recipeIngredients: [{ name: 'Reis', qty: 750, unit: 'g' }] };
const data = () => ({ freezerMeals: [meal], cooks: [{ slot: 1, mealId: 'm1' }], shopping: [], stock: [{ id: 's1', name: 'Reis', closed: 1, opened: 0, packSize: 500, packUnit: 'g' }] });

test('adds a physical manual item without a stock purchase link and is idempotent', () => {
  const d = data();
  addPlannedShortages(d, [shortageKey({ name: 'Reis', unit: 'g' })]);
  addPlannedShortages(d, [shortageKey({ name: 'Reis', unit: 'g' })]);
  expect(d.shopping).toHaveLength(1);
  expect(d.shopping[0]).toMatchObject({ name: 'Reis', qty: 250, unit: 'g', done: false });
  expect(d.shopping[0].stockId).toBeUndefined();
});
test('refreshes the total shortage across slots without changing unrelated items', () => {
  const d = data();
  d.shopping.push({ id: 'manual', name: 'Reis', qty: 2, unit: 'Packungen' });
  addPlannedShortages(d, [shortageKey({ name: 'Reis', unit: 'g' })]);
  d.cooks.push({ slot: 2, mealId: 'm1' });
  addPlannedShortages(d, [shortageKey({ name: 'Reis', unit: 'g' })]);
  expect(d.shopping).toHaveLength(2);
  expect(d.shopping[1].qty).toBe(1000);
  expect(d.shopping[0].qty).toBe(2);
});
test('does not add uncertain or covered requirements', () => {
  const d = data();
  d.stock[0].packSize = 1000;
  addPlannedShortages(d, [shortageKey({ name: 'Reis', unit: 'g' })]);
  expect(d.shopping).toEqual([]);
  d.stock[0].packSize = null;
  addPlannedShortages(d, [shortageKey({ name: 'Reis', unit: 'g' })]);
  expect(d.shopping).toEqual([]);
});

test('adds only selected current shortages and ignores an empty selection', () => {
  const d = data();
  d.freezerMeals = [{ ...meal, recipeIngredients: [...meal.recipeIngredients, { name: 'Tomaten', qty: 400, unit: 'g' }] }];
  addPlannedShortages(d, []);
  expect(d.shopping).toEqual([]);
  addPlannedShortages(d, [shortageKey({ name: 'Tomaten', unit: 'g' })]);
  expect(d.shopping).toHaveLength(1);
  expect(d.shopping[0]).toMatchObject({ name: 'Tomaten', qty: 400, unit: 'g' });
});
