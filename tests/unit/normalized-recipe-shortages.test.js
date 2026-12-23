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

const linkedId = 'physical-manual:linked:["meal-a","cook:cook-a","legacy:0"]';

test('computes a v2 physical shortage and atomically saves a linked source', () => {
  const { data, actions, update, runInventoryWorkflow } = setup();
  expect(unlistedRecipeShortages(data)).toEqual([{ name: 'Beans', qty: 1600, unit: 'g', recipes: ['Fabada'] }]);
  actions.addMissingRecipeIngredients([key]);
  expect(update).not.toHaveBeenCalled();
  expect(runInventoryWorkflow).toHaveBeenCalledWith('add_normalized_recipe_shortages', {
    linked: expect.objectContaining({ recipes: [expect.objectContaining({ id:'meal-a', expected:data.freezerMeals[0] })],
      shopping: [{ id:linkedId,expected:null,next:expect.objectContaining({name:'Beans',qty:1600,unit:'g',recipeLink:expect.objectContaining({recipeId:'meal-a'})}) }] })
  }, expect.any(Function));
  expect(data.shopping).toEqual([]);
});

test('preserves a source-less old manual row and only adds uncovered need; completed history is not used as credit', () => {
  const previous = { name:'Beans',qty:1000,unit:'g',done:false };
  const existing = setup(previous);
  existing.actions.addMissingRecipeIngredients([key]);
  const first = existing.runInventoryWorkflow.mock.calls[0][1].linked;
  expect(first.scope.shopping).toEqual([{id,...previous}]);
  expect(first.shopping).toEqual([{ id:linkedId,expected:null,next:expect.objectContaining({qty:600}) }]);
  expect(existing.data.shopping).toEqual([{id,...previous}]);
  const complete = setup({ ...previous, done:true });
  complete.actions.addMissingRecipeIngredients([key]);
  expect(complete.runInventoryWorkflow.mock.calls[0][1].linked.shopping[0].next.qty).toBe(1600);
});
