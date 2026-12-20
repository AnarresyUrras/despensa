import { expect, test, vi } from 'vitest';
import { createCookingActions } from '../../src/features/meal-planning/cookingActions.js';
import { createFreezerActions } from '../../src/features/freezer/freezerActions.js';

const meal = { id: 'meal', name: 'Fictional rice', portions: 0, recipeServings: 4,
  recipeIngredients: [{ name: 'Reis', qty: 1000, unit: 'g' }] };
const cook = { id: 'cook:1', slot: 1, mealId: meal.id };
const layouts = [{ id: 'freezer-layout:a', name: 'Large freezer', preferred: true, compartments: [{ id: 'freezer-box:a' }] },
  { id: 'freezer-layout:b', name: 'Small freezer', compartments: [{ id: 'freezer-box:b' }] }];

test.each([
  [1, 'complete_cooking', true], [1, 'recook_meal', false],
  [2, 'complete_normalized_cooking', true], [2, 'recook_normalized_meal', false]
])('Cooking v%s: %s waits for valid freezer confirmation', (storageVersion, action, planned) => {
  const requestCookingFreezer = vi.fn();
  const runInventoryWorkflow = vi.fn();
  const setMessage = vi.fn();
  const data = { storageVersion, freezerMeals: [meal], freezerLayouts: layouts, stock: [], cooks: [cook] };
  const deps = { supabase: {}, dataRef: { current: data }, requestCookingFreezer, runInventoryWorkflow, setMessage };
  prompt.mockReturnValueOnce('2').mockReturnValueOnce('1').mockReturnValueOnce('1');
  if (planned) createCookingActions(deps).cookDone(1);
  else createFreezerActions(deps).recookMeal(meal);
  expect(requestCookingFreezer).toHaveBeenCalledTimes(1);
  expect(runInventoryWorkflow).not.toHaveBeenCalled();
  const [details, select] = requestCookingFreezer.mock.calls[0];
  expect(details).toMatchObject({ medium: 1, small: 1, cookedServings: 2, mealName: meal.name });
  select({ layoutId: 'freezer-layout:missing', boxId: 'freezer-box:b' });
  expect(runInventoryWorkflow).not.toHaveBeenCalled();
  expect(setMessage).toHaveBeenCalled();
  select({ layoutId: 'freezer-layout:b', boxId: 'freezer-box:b' });
  expect(runInventoryWorkflow).toHaveBeenCalledExactlyOnceWith(action, {
    ...(planned ? { cook } : { mealId: meal.id }),
    medium: 1, small: 1, cookedServings: 2, expectedRecipeServings: 4,
    expectedRecipeIngredients: meal.recipeIngredients, freezerLayoutId: 'freezer-layout:b', freezerBoxId: 'freezer-box:b'
  }, expect.any(Function));
});

test('BUG-149: rejects a compartment belonging to another freezer before sending a request', () => {
  const requestCookingFreezer = vi.fn();
  const runInventoryWorkflow = vi.fn();
  const setMessage = vi.fn();
  const data = { freezerMeals: [meal], freezerLayouts: layouts, cooks: [cook] };
  prompt.mockReturnValueOnce('2').mockReturnValueOnce('1').mockReturnValueOnce('1');
  createCookingActions({ supabase: {}, dataRef: { current: data }, requestCookingFreezer, runInventoryWorkflow, setMessage }).cookDone(1);
  requestCookingFreezer.mock.calls[0][1]({ layoutId: 'freezer-layout:b', boxId: 'freezer-box:a' });
  expect(runInventoryWorkflow).not.toHaveBeenCalled();
  expect(setMessage).toHaveBeenCalled();
});
