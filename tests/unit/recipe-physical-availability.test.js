import { test, expect } from 'vitest';
import { recipeAvailability } from '../../src/features/recipes/recipeAvailability.js';

const rice = { id: 'a', name: 'Reis', ean: '123', packSize: 500, packUnit: 'g', closed: 2, opened: 0 };
const ingredient = { name: 'Reis', qty: 1, unit: 'kg' };
const meal = (...recipeIngredients) => ({ recipeIngredients });

test('requirements remain physical when the package size or stock identity changes', () => {
  const first = recipeAvailability([meal(ingredient)], [rice])[0];
  const second = recipeAvailability([meal(ingredient)], [{ ...rice, id: 'b', packSize: 1000, closed: 1 }])[0];
  expect(first).toMatchObject({ required: 1000, available: 1000, missing: 0, unit: 'g', status: 'available' });
  expect(second).toEqual(first);
});
test('combines confirmed equivalent products in different package sizes', () => {
  const mapping = meal({ ...ingredient, stockId: 'old', productEan: '456', reuseMapping: true });
  const stock = [ { ...rice, closed: 1 }, { ...rice, id: 'b', name: 'Basmati', ean: '456', packSize: 1000, closed: 1 } ];
  expect(recipeAvailability([meal(ingredient)], stock, [mapping])[0]).toMatchObject({ available: 1500, missing: 0 });
});
test('does not count a product twice across repeated ingredients or recipes', () => {
  const rows = recipeAvailability([meal(ingredient), meal(ingredient)], [rice]);
  expect(rows.map(row => row.missing)).toEqual([0, 1000]);
});
test('does not silently count unconfirmed suggestions or incompatible units', () => {
  const stock = [{ ...rice, name: 'Basmati Reis' }, { ...rice, id: 'b', packUnit: 'ml' }];
  expect(recipeAvailability([meal(ingredient)], stock)[0]).toMatchObject({ available: 0, missing: null, status: 'review' });
});
test('reports unknown opened contents without inventing a shortage', () => {
  expect(recipeAvailability([meal(ingredient)], [{ ...rice, closed: 1, opened: 1 }])[0]).toMatchObject({ available: 500, missing: null, status: 'review' });
});
test('reports a known shortage in physical units even with no stock', () => {
  expect(recipeAvailability([meal(ingredient)], [])[0]).toMatchObject({ required: 1000, available: 0, missing: 1000, status: 'short' });
});
test('uses known open contents and does not mutate stock', () => {
  const stock = [{ ...rice, closed: 1, opened: 1, openedRemaining: 300, remainingEstimated: true }];
  const before = structuredClone(stock);
  expect(recipeAvailability([meal(ingredient)], stock)[0]).toMatchObject({ available: 800, missing: 200, estimated: true });
  expect(stock).toEqual(before);
});
test('flags unsupported culinary units without fabricating a quantity', () => {
  expect(recipeAvailability([meal({ name: 'Salz', qty: 1, unit: 'TL' })], [])[0]).toMatchObject({ required: null, missing: null, status: 'review' });
});
