import { expect, test } from 'vitest';
import { planRecipeStockAssignment } from '../../src/features/recipes/recipeStockAssignment.js';
import { matchesProductReference } from '../../src/features/recipes/recipeEquivalences.js';
import { createInventoryWorkflow, isNormalizedInventoryWorkflow } from '../../src/services/inventoryWorkflows.js';
import { createInventoryOutboxDraft, createOutboxScope } from '../../src/services/outbox/operationContract.js';

const ingredients = [{ name: 'Green beans', qty: 400, unit: 'g' }, { name: 'Spice', qty: 1, unit: 'g' }];
const recipe = { id: 'stew', recipeIngredients: ingredients, recipeSteps: ['Cook'], recipeServings: 2 };
const stock = [
  { id: 'frozen', productId: 'product-a', freezerBoxId: 'freezer-box:a', closed: 1, opened: 0 },
  { id: 'pantry', productId: 'product-b', closed: 2, opened: 0 }
];
const products = [{ id: 'product-a', name: 'Frozen beans', ean: '0001234' }, { id: 'product-b', name: 'Beans' }];
const data = { storageVersion: 2, freezerMeals: [recipe], stock, products };
const request = { mealId: recipe.id, index: 0, expectedIngredients: ingredients, stockId: 'frozen' };

test('v2 links frozen stock using the product ID and the master barcode without changing the recipe or counts', () => {
  const prior = structuredClone(data);
  const planned = planRecipeStockAssignment(data, request);
  expect(planned.ingredients[0]).toEqual({
    ...ingredients[0], stockId: 'frozen', productId: 'product-a', productEan: '0001234'
  });
  expect(planned.ingredients[1]).toBe(ingredients[1]);
  expect(planned.meal).toBe(recipe);
  expect(data).toEqual(prior);
  expect(matchesProductReference(planned.ingredients[0], { ...stock[0], name: 'Renamed' })).toBe(true);
  expect(matchesProductReference(planned.ingredients[0], { ...stock[1], name: 'Green beans' })).toBe(false);
});

test('v2 replaces a freezer reference with a pantry choice without leaving obsolete metadata', () => {
  const linked = planRecipeStockAssignment(data, request).ingredients;
  const next = { ...data, freezerMeals: [{ ...recipe, recipeIngredients: [{ ...linked[0], reuseMapping: true }, linked[1]] }] };
  const expected = next.freezerMeals[0].recipeIngredients;
  const existing = planRecipeStockAssignment(next, { ...request, expectedIngredients: expected });
  expect(existing.ingredients).toBe(expected);
  const planned = planRecipeStockAssignment(next, { ...request, expectedIngredients: expected, stockId: 'pantry' });
  expect(planned.ingredients[0]).toEqual({ ...ingredients[0], stockId: 'pantry', productId: 'product-b' });
});

test('a stale recipe or deleted product cannot submit a v2 stock assignment', () => {
  expect(() => planRecipeStockAssignment(data, { ...request, expectedIngredients: [] })).toThrow(/geändert/);
  expect(() => planRecipeStockAssignment({ ...data, products: [] }, request)).toThrow(/nicht mehr/);
});

test('the v2 assignment outbox only accepts a slot in the recipe snapshot and a stock ID', () => {
  const action = 'assign_normalized_recipe_stock';
  const household = '00000000-0000-4000-8000-000000000002';
  const scope = createOutboxScope('https://fictional.example', '00000000-0000-4000-8000-000000000001', household);
  const create = payload => createInventoryOutboxDraft(scope, createInventoryWorkflow(household, action, payload), 100);
  expect(isNormalizedInventoryWorkflow(action)).toBe(true);
  expect(create(request).payload.rpc).toBe(action);
  expect(() => create({ ...request, index: 3 })).toThrow();
  expect(() => create({ ...request, productId: 'unexpected' })).toThrow();
});


test('price-detail assignment uses recurring reference without a quantity or available-stock requirement, and preserves unrelated fields',()=>{
  const unmeasured={...ingredients[0],qty:'to taste',unit:'',ignoreCost:false};
  const snapshot={...data,stock:stock.map(row=>({...row,closed:0,opened:0})),freezerMeals:[{...recipe,recipeIngredients:[unmeasured,ingredients[1]]}]};
  const before=structuredClone(snapshot),expected=snapshot.freezerMeals[0].recipeIngredients;
  const chosen=planRecipeStockAssignment(snapshot,{...request,expectedIngredients:expected,reuseMapping:true});
  expect(chosen.ingredients[0]).toMatchObject({...unmeasured,stockId:'frozen',productId:'product-a',reuseMapping:true});
  expect(chosen.ingredients[1]).toBe(expected[1]);
  expect(snapshot).toEqual(before);
  const next={...snapshot,freezerMeals:[{...recipe,recipeIngredients:chosen.ingredients}]};
  const changed=planRecipeStockAssignment(next,{...request,expectedIngredients:chosen.ingredients,reuseMapping:false});
  expect(changed.ingredients[0].reuseMapping).toBe(false);
  expect(()=>planRecipeStockAssignment(next,{...request,expectedIngredients:expected,reuseMapping:true})).toThrow(/geändert/u);
});
