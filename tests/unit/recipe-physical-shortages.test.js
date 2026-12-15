import { test, expect } from 'vitest';
import { recipePhysicalShortages } from '../../src/features/recipes/recipePhysicalShortages.js';

const meal = (name, ...recipeIngredients) => ({ name, recipeIngredients });
const rice = { name: 'Reis', qty: 750, unit: 'g' };
const stock = [{ id: 'a', name: 'Reis', packSize: 500, packUnit: 'g', closed: 2, opened: 0 }];

test('aggregates only the physical shortage across planned recipes', () => {
  expect(recipePhysicalShortages([meal('A', rice), meal('B', rice)], stock)).toEqual([
    { name: 'Reis', unit: 'g', qty: 500, recipes: ['B'] }
  ]);
});
test('combines normalized names and units without merging different dimensions', () => {
  expect(recipePhysicalShortages([meal('A', rice), meal('B', { name: ' reis ', qty: 1, unit: 'kg' }), meal('C', { name: 'Reis', qty: 2, unit: 'Stk' })], [])).toEqual([
    { name: 'Reis', unit: 'g', qty: 1750, recipes: ['A', 'B'] },
    { name: 'Reis', unit: 'Stk', qty: 2, recipes: ['C'] }
  ]);
});
test('does not fabricate a shortage when opened contents are unknown', () => {
  expect(recipePhysicalShortages([meal('A', rice)], [{ ...stock[0], closed: 1, opened: 1 }])).toEqual([]);
});
test('does not include unsupported culinary units or legacy package lists', () => {
  expect(recipePhysicalShortages([meal('A', { name: 'Salz', qty: 2, unit: 'TL' }), { name: 'B', ingredients: [{ name: 'Reis', qty: 2 }] }], [])).toEqual([]);
});
test('uses equivalences from saved recipes that are not planned', () => {
  const mapping = meal('Mapping', { ...rice, stockId: 'old', productEan: '123', reuseMapping: true });
  expect(recipePhysicalShortages([meal('A', rice)], [{ ...stock[0], name: 'Basmati', ean: '123' }], [mapping])).toEqual([]);
});
