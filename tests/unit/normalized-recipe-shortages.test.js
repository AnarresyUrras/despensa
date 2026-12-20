import { expect, test, vi } from 'vitest';
import { fromNormalizedRows } from '../../src/domain/normalizedHousehold.js';
import { createShoppingActions } from '../../src/features/shopping/shoppingActions.js';
import { unlistedRecipeShortages } from '../../src/features/shopping/recipeShortageShopping.js';

const household = '00000000-0000-4000-8000-000000000001';
const location = 'loc-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const product = 'product-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const key = '["beans","g"]';
const id = 'physical-manual:' + key;
const row = (kind, id, fields) => ({ household_id: household, kind, id, data: { id, ...fields } });

function setup(previous) {
  const data = fromNormalizedRows([
    row('location', location, { type: 'custom', customName: 'Shelf' }),
    row('product', product, { name: 'Beans', ean: '', categoryId: null, defaultLocationId: location,
      stockUnit: 'cans', packSize: 400, packUnit: 'g' }),
    row('stock', 'stock-a', { productId: product, locationId: location,
      closed: 1, opened: 0, min: 0, openedRemaining: null }),
    row('meal', 'meal-a', { name: 'Fabada', recipeIngredients: [
      { name: 'Beans', qty: 2000, unit: 'g', productId: product }
    ] }),
    row('cook', 'cook-a', { mealId: 'meal-a', slot: 1 }),
    ...(previous ? [row('shopping', id, previous)] : [])
  ], household);
  const runInventoryWorkflow = vi.fn();
  const update = vi.fn();
  const actions = createShoppingActions({ dataRef: { current: data }, runInventoryWorkflow, update });
  return { data, runInventoryWorkflow, update, actions };
}

test('computes a v2 physical shortage with resolved pack size and saves only a manual shopping row', () => {
  const { data, actions, update, runInventoryWorkflow } = setup();
  expect(unlistedRecipeShortages(data)).toEqual([{ name: 'Beans', qty: 1600, unit: 'g', recipes: ['Fabada'] }]);
  actions.addMissingRecipeIngredients([key]);
  expect(update).not.toHaveBeenCalled();
  expect(runInventoryWorkflow).toHaveBeenCalledWith('add_normalized_recipe_shortages', {
    entries: [{ id, name: 'Beans', qty: 1600, unit: 'g', expected: null }]
  }, expect.any(Function));
  expect(data.shopping).toEqual([]);
});

test('sends the existing row as a concurrency precondition and ignores a completed row', () => {
  const previous = { name: 'Beans', qty: 1000, unit: 'g', done: false };
  const existing = setup(previous);
  existing.actions.addMissingRecipeIngredients([key]);
  expect(existing.runInventoryWorkflow).toHaveBeenCalledWith('add_normalized_recipe_shortages', {
    entries: [{ id, name: 'Beans', qty: 1600, unit: 'g', expected: { id, ...previous } }]
  }, expect.any(Function));
  const complete = setup({ ...previous, done: true });
  complete.actions.addMissingRecipeIngredients([key]);
  expect(complete.runInventoryWorkflow).not.toHaveBeenCalled();
});
