import { test, expect } from 'vitest';
import { consumeIngredients } from '../../src/features/recipes/ingredientRules.js';

const rice = (overrides = {}) => ({ id: 'rice', name: 'Reis', closed: 3, opened: 1,
  packSize: 500, packUnit: 'g', openedRemaining: 150, remainingEstimated: true, ...overrides });
const recipe = (qty, overrides = {}) => ({ name: 'Rezept', ingredients: [{ stockId: 'rice', name: 'Reis', qty: 3 }],
  recipeIngredients: [{ name: 'Reis', qty, unit: 'g', ...overrides }] });
const cook = (stock, meal, freezerMeals = []) => {
  const data = { stock, freezerMeals };
  const movements = [];
  const result = consumeIngredients(data, meal, 'Gekocht', (_, item, direction, qty) => movements.push([item.id, direction, qty]));
  return { result, movements };
};

test('deducts current whole closed packages instead of stored legacy counts', () => {
  for (const size of [500, 1000]) {
    const item = rice({ packSize: size });
    const meal = recipe(1000);
    const before = structuredClone(meal);
    const { result, movements } = cook([item], meal);
    expect(item.closed).toBe(3 - 1000 / size);
    expect(item.opened).toBe(1);
    expect(item.openedRemaining).toBe(150);
    expect(item.remainingEstimated).toBe(true);
    expect(meal).toEqual(before);
    expect(movements).toEqual([['rice', 'out', 1000 / size]]);
    expect(result.missing).toEqual([]);
    expect(result.review).toEqual([]);
  }
});
test('does not round or fall back to legacy quantities for an unresolved ingredient', () => {
  for (const qty of [750, 2000]) {
    const item = rice();
    const before = structuredClone(item);
    const { result, movements } = cook([item], recipe(qty));
    expect(item).toEqual(before);
    expect(movements).toEqual([]);
    expect(result.review).toEqual(['Reis']);
    expect(result.missing).toEqual([]);
  }
});
test('uses a confirmed reusable reference with the current package size', () => {
  const item = rice({ id: 'new', name: 'Basmati', ean: '123', packSize: 1000 });
  const mapping = recipe(1000, { stockId: 'old', productEan: '123', reuseMapping: true });
  const { movements } = cook([item], recipe(1000), [mapping]);
  expect(item.closed).toBe(2);
  expect(movements).toEqual([['new', 'out', 1]]);
});
test('does not deduct ambiguous products', () => {
  const stock = [rice(), rice({ id: 'other' })];
  const before = structuredClone(stock);
  const { result } = cook(stock, recipe(500));
  expect(stock).toEqual(before);
  expect(result.review).toEqual(['Reis']);
});
test('reserves the same product once and logs the summed deduction', () => {
  const item = rice();
  const meal = recipe(500);
  meal.recipeIngredients.push({ name: 'Reis', qty: 1000, unit: 'g' });
  const { result, movements } = cook([item], meal);
  expect(item.closed).toBe(0);
  expect(movements).toEqual([['rice', 'out', 3]]);
  expect(result.review).toEqual([]);
});
test('keeps the previous consumption behavior for recipes without structured ingredients', () => {
  const item = rice();
  const { result, movements } = cook([item], { ...recipe(500), recipeIngredients: [] });
  expect(item.opened).toBe(0);
  expect(item.closed).toBe(1);
  expect(item.openedRemaining).toBe(null);
  expect(result.missing).toEqual([]);
  expect(movements).toEqual([['rice', 'out', 3]]);
});
