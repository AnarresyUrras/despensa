import { test, expect } from 'vitest';
import { deriveShoppingRequirements } from '../../src/features/shopping/shoppingRequirements.js';
import { unlistedRecipeShortages, addPlannedShortages, shortageKey } from '../../src/features/shopping/recipeShortageShopping.js';

const data = () => ({ stock: [{ id: 's1', name: 'Reis', closed: 1, opened: 0, min: 2, unit: 'Packungen', packSize: 500, packUnit: 'g' }], freezerMeals: [{ id: 'm1', name: 'Rice', ingredients: [{ stockId: 's1', name: 'Reis', qty: 3 }, { name: 'Salt', qty: 1 }], recipeIngredients: [{ name: 'Reis', qty: 750, unit: 'g' }] }], cooks: [{ slot: 1, mealId: 'm1' }], shopping: [] });

test('structured recipes do not produce legacy package requirements; minimum remains', () => {
  expect(deriveShoppingRequirements(data()).map(({ id, qty }) => ({ id, qty }))).toEqual([{ id: 'auto:s1', qty: 1 }]);
});
test('empty structured ingredients preserve legacy recipes', () => {
  const d = data(); d.freezerMeals[0].recipeIngredients = [];
  expect(deriveShoppingRequirements(d).map(({ id, qty }) => ({ id, qty }))).toEqual([{ id: 'auto:s1', qty: 4 }, { id: 'rez:salt', qty: 1 }]);
});
test('only unlisted physical shortage remains in the preview', () => {
  const d = data();
  expect(unlistedRecipeShortages(d)[0].qty).toBe(250);
  addPlannedShortages(d, [shortageKey({ name: 'Reis', unit: 'g' })]);
  expect(unlistedRecipeShortages(d)).toEqual([]);
  d.cooks.push({ slot: 2, mealId: 'm1' });
  expect(unlistedRecipeShortages(d)[0].qty).toBe(750);
  expect(d.shopping[0].qty).toBe(250);
});
