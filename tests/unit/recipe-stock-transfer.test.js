import { expect, test } from 'vitest';
import { consumeIngredients } from '../../src/features/recipes/ingredientRules.js';

const rice = { id: 'rice', name: 'Rice', packSize: 500, packUnit: 'g', opened: 1, closed: 3, openedRemaining: 300, remainingEstimated: true };

test('cooking invalidates opened remainder and keeps package size', () => {
  const stock = { ...rice };
  consumeIngredients({ stock: [stock] }, { ingredients: [{ stockId: 'rice', qty: 2 }] }, 'Cooking', () => {});
  expect(stock).toMatchObject({ closed: 2, opened: 0, packSize: 500, openedRemaining: null, remainingEstimated: false });
});
