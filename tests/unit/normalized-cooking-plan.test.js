import { expect, test, vi } from 'vitest';
import { createCookingActions } from '../../src/features/meal-planning/cookingActions.js';
import { createInventoryWorkflow, isNormalizedInventoryWorkflow } from '../../src/services/inventoryWorkflows.js';
import { createInventoryOutboxDraft, createOutboxScope } from '../../src/services/outbox/operationContract.js';

const meal = { id: 'recipe', name: 'Fictional stew' };
const ingredient = { id: 'peas', name: 'Fictional peas', freezerItemType: 'ingredient' };
const slot = { id: 'cook:1', slot: 1, name: 'Previous recipe', mealId: 'old', instanceId: 'old-instance' };

function setup(version, cooks = []) {
  const update = vi.fn();
  const runInventoryWorkflow = vi.fn();
  const formRetry = vi.fn();
  const deps = { dataRef: { current: { storageVersion: version, freezerMeals: [meal, ingredient], cooks } },
    supabase: {}, update, runInventoryWorkflow, formRetry };
  return { ...deps, actions: createCookingActions(deps) };
}

test('v2 schedules a recipe with an exact expectation for the current cooking slot', () => {
  const save = vi.fn();
  const { actions, update, runInventoryWorkflow } = setup(2, [slot]);
  actions.setCook(1, meal.id, save);
  expect(runInventoryWorkflow).toHaveBeenCalledExactlyOnceWith(
    'set_normalized_cooking_slot', { slot: 1, mealId: meal.id, expected: slot }, save
  );
  expect(update).not.toHaveBeenCalled();
});

test('v2 removes only the cooking slot the user actually saw', () => {
  const { actions, update, runInventoryWorkflow } = setup(2, [slot]);
  actions.removeCook(1);
  actions.removeCook(2);
  expect(runInventoryWorkflow).toHaveBeenCalledExactlyOnceWith(
    'set_normalized_cooking_slot', { slot: 1, mealId: null, expected: slot }, undefined
  );
  expect(update).not.toHaveBeenCalled();
});

test('v2 refuses missing recipes, ingredients and invalid slot numbers before writing', () => {
  const { actions, update, runInventoryWorkflow } = setup(2);
  actions.setCook(1, ingredient.id);
  actions.setCook(1, 'missing');
  actions.setCook(3, meal.id);
  expect(runInventoryWorkflow).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
  actions.setCook(2, meal.id);
  expect(runInventoryWorkflow).toHaveBeenCalledExactlyOnceWith(
    'set_normalized_cooking_slot', { slot: 2, mealId: meal.id, expected: null }, undefined
  );
});

test('v1 still uses its existing local/mutation path', () => {
  const { actions, update, runInventoryWorkflow } = setup(1, [slot]);
  actions.setCook(1, meal.id);
  const draft = { freezerMeals: [meal], cooks: [{ ...slot }] };
  update.mock.calls[0][0](draft);
  expect(draft.cooks[0]).toMatchObject({ mealId: meal.id, id: slot.id });
  actions.removeCook(1);
  update.mock.calls[1][0](draft);
  expect(draft.cooks).toEqual([]);
  expect(runInventoryWorkflow).not.toHaveBeenCalled();
});

test('the durable outbox rejects an invalid v2 cooking slot contract', () => {
  const action = 'set_normalized_cooking_slot';
  const household = '00000000-0000-4000-8000-000000000002';
  const scope = createOutboxScope('https://fictional.example', '00000000-0000-4000-8000-000000000001', household);
  const make = payload => createInventoryOutboxDraft(scope, createInventoryWorkflow(household, action, payload), 100);
  expect(isNormalizedInventoryWorkflow(action)).toBe(true);
  expect(make({ slot: 1, mealId: meal.id, expected: slot }).payload.rpc).toBe(action);
  expect(() => make({ slot: 8, mealId: meal.id, expected: null })).toThrow();
  expect(() => make({ slot: 1, mealId: null, expected: null })).toThrow();
  expect(() => make({ slot: 2, mealId: meal.id, expected: slot })).toThrow();
});
