import { describe, expect, test, vi } from 'vitest';
import { askCookingYield } from '../../src/features/recipes/cookingYield.js';
import { createCookingActions } from '../../src/features/meal-planning/cookingActions.js';
import { createFreezerActions } from '../../src/features/freezer/freezerActions.js';
import { consumeIngredients } from '../../src/features/recipes/ingredientRules.js';
import { createInventoryWorkflow, confirmInventoryWorkflow } from '../../src/services/inventoryWorkflows.js';

const meal = { id: 'meal', recipeServings: 12, recipeIngredients: [{ name: 'Reis', qty: 1000, unit: 'g' }] };
const stock = () => ({ id: 'rice', name: 'Reis', closed: 5, opened: 1, packSize: 500, packUnit: 'g', openedRemaining: 150 });

describe('COOK-01 actual cooked yield', () => {
  test.each([[6, 1], [12, 2], [24, 4], [3, 1]])('scales %i servings and takes %i closed packages as needed', (servings, packages) => {
    const item = stock();
    const original = structuredClone(meal);
    const log = vi.fn();
    const result = consumeIngredients({ stock: [item], freezerMeals: [meal] }, meal, 'Cooked', log, servings);
    expect(item.closed).toBe(5 - packages);
    expect(item.openedRemaining).toBe(servings === 3 ? 400 : 150);
    expect(item.opened).toBe(1);
    expect(result.review).toEqual([]);
    expect(log).toHaveBeenCalledTimes(1);
    expect(meal).toEqual(original);
  });

  test('cancellation, invalid yield and legacy recipe do not construct a scaled request', () => {
    const message = vi.fn();
    prompt.mockReturnValueOnce(null).mockReturnValueOnce('0').mockReturnValueOnce('6');
    expect(askCookingYield(meal, 6, message)).toBeNull();
    expect(askCookingYield(meal, 6, message)).toBeNull();
    expect(message).toHaveBeenCalled();
    expect(askCookingYield(meal, 6, message)).toEqual({ cookedServings: 6, expectedRecipeServings: 12, expectedRecipeIngredients: meal.recipeIngredients });
    expect(askCookingYield({ ...meal, recipeServings: null }, 6)).toEqual({});
    expect(prompt).toHaveBeenCalledTimes(3);
  });

  test('recooks locally with a different yield without changing the saved recipe', () => {
    const data = { stock: [stock()], freezerMeals: [{ ...structuredClone(meal), portions: 0 }] };
    const clearCookingYield = vi.fn();
    const actions = createFreezerActions({
      dataRef: { current: data }, update: (mutator, done) => { mutator(data); done(); },
      logMove: vi.fn(), offerMissing: vi.fn(), clearCookingYield, suggestedCookingYield: () => 24
    });
    prompt.mockReturnValueOnce('24').mockReturnValueOnce('2').mockReturnValueOnce('0');
    actions.recookMeal(data.freezerMeals[0]);
    expect(prompt).toHaveBeenNthCalledWith(1, expect.stringContaining('insgesamt'), '24');
    expect(data.stock[0].closed).toBe(1);
    expect(data.freezerMeals[0]).toMatchObject({ portions: 2, recipeServings: 12, recipeIngredients: meal.recipeIngredients });
    expect(clearCookingYield).toHaveBeenCalledTimes(1);
  });

  test('sends the original recipe and confirmed total separately from freezer counts to the atomic workflow', () => {
    const cook = { id: 'cook:1', slot: 1, mealId: meal.id };
    const runInventoryWorkflow = vi.fn();
    const data = { stock: [stock()], freezerMeals: [meal], cooks: [cook] };
    const actions = createCookingActions({ supabase: {}, dataRef: { current: data }, runInventoryWorkflow, suggestedCookingYield: () => 6 });
    prompt.mockReturnValueOnce('6').mockReturnValueOnce('4').mockReturnValueOnce('0');
    actions.cookDone(1);
    expect(runInventoryWorkflow).toHaveBeenCalledExactlyOnceWith('complete_cooking', {
      cook, medium: 4, small: 0, cookedServings: 6, expectedRecipeServings: 12, expectedRecipeIngredients: meal.recipeIngredients
    }, expect.any(Function));
    expect(data.stock[0].closed).toBe(5);
    expect(data.cooks).toEqual([cook]);
  });

  test.each(['complete_cooking', 'recook_meal'])('uses a fail-closed RPC and checks the yield receipt for %s', async action => {
    const operation = createInventoryWorkflow('household', action, { cookedServings: 6 });
    const data = { action, replayed: false, records: [{ id: 'meal', kind: 'meal' }], used: [], missing: [], cookedServings: 6 };
    const rpc = vi.fn().mockResolvedValueOnce({ data: { ...data, cookedServings: 12 } }).mockResolvedValueOnce({ data });
    await expect(confirmInventoryWorkflow({ rpc }, operation)).rejects.toThrow('Gekochte Portionen');
    expect(operation.confirmed).toBe(false);
    await confirmInventoryWorkflow({ rpc }, operation);
    expect(operation.confirmed).toBe(true);
    expect(rpc).toHaveBeenNthCalledWith(1, action + '_with_yield', operation.request);
    expect(rpc).toHaveBeenNthCalledWith(2, action + '_with_yield', operation.request);
  });
});

describe('BUG-149 cooking destination receipts', () => {
  test.each(['complete_cooking', 'recook_meal'])('requires the selected destination and yield to be confirmed for %s', async action => {
    const operation = createInventoryWorkflow('household', action, { cookedServings: 6, freezerLayoutId: 'freezer-layout:small' });
    const data = { action, replayed: false, records: [{ id: 'meal', kind: 'meal' }], used: [], missing: [], cookedServings: 6 };
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data })
      .mockResolvedValueOnce({ data: { ...data, freezerLayoutId: 'freezer-layout:large' } })
      .mockResolvedValueOnce({ data: { ...data, freezerLayoutId: 'freezer-layout:small', cookedServings: 12 } })
      .mockResolvedValueOnce({ data: { ...data, freezerLayoutId: 'freezer-layout:small' } });

    await expect(confirmInventoryWorkflow({ rpc }, operation)).rejects.toThrow('Gefrierschrank');
    await expect(confirmInventoryWorkflow({ rpc }, operation)).rejects.toThrow('Gefrierschrank');
    await expect(confirmInventoryWorkflow({ rpc }, operation)).rejects.toThrow('Gekochte Portionen');
    expect(operation.confirmed).toBe(false);
    await confirmInventoryWorkflow({ rpc }, operation);
    expect(operation.confirmed).toBe(true);
    expect(rpc.mock.calls).toEqual(Array.from({ length: 4 }, () => [action + '_with_destination', operation.request]));
  });

  test('uses the destination RPC even for an unscaled legacy recipe', async () => {
    const action = 'complete_cooking';
    const operation = createInventoryWorkflow('household', action, { freezerLayoutId: 'freezer-layout:small' });
    const rpc = vi.fn().mockResolvedValue({ data: { action, replayed: false,
      records: [{ id: 'meal', kind: 'meal' }], used: [], missing: [], freezerLayoutId: 'freezer-layout:small' } });
    await confirmInventoryWorkflow({ rpc }, operation);
    expect(operation.confirmed).toBe(true);
    expect(rpc).toHaveBeenCalledExactlyOnceWith('complete_cooking_with_destination', operation.request);
  });
});

test.each(['complete_cooking', 'recook_meal'])('requires the exact compartment receipt for %s', async action => {
  const operation = createInventoryWorkflow('household', action, { cookedServings: 6,
    freezerLayoutId: 'freezer-layout:b', freezerBoxId: 'freezer-box:b' });
  const data = { action, replayed: false, records: [{ id: 'meal', kind: 'meal' }],
    used: [], missing: [], cookedServings: 6, freezerLayoutId: 'freezer-layout:b' };
  const rpc = vi.fn().mockResolvedValueOnce({ data })
    .mockResolvedValueOnce({ data: { ...data, freezerBoxId: 'freezer-box:a' } })
    .mockResolvedValueOnce({ data: { ...data, freezerBoxId: 'freezer-box:b' } });
  await expect(confirmInventoryWorkflow({ rpc }, operation)).rejects.toThrow('Fach');
  await expect(confirmInventoryWorkflow({ rpc }, operation)).rejects.toThrow('Fach');
  expect(operation.confirmed).toBe(false);
  await confirmInventoryWorkflow({ rpc }, operation);
  expect(operation.confirmed).toBe(true);
  expect(rpc.mock.calls).toEqual(Array.from({ length: 3 }, () => [action + '_with_compartment', operation.request]));
});
