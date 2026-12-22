import { expect, test, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { fromNormalizedRows, selectResolvedStock } from '../../src/domain/normalizedHousehold.js';
import { RecipeStockAssignment } from '../../src/features/meal-planning/RecipeStockAssignment.jsx';
import { planRecipeStockAssignment } from '../../src/features/recipes/recipeStockAssignment.js';

test('the v2 picker finds the frozen placement by box and saves its canonical product identity', async () => {
  const household = 'b828c2d3-e14a-4fb9-8971-df3c6bdb0f6f';
  const freezer = 'loc-9a7b5cf7-d891-44ce-b886-3810d8f6dd09';
  const pantry = 'loc-9a7b5cf7-d891-44ce-b886-3810d8f6dd10';
  const frozen = 'product-9a7b5cf7-d891-44ce-b886-3810d8f6dd11';
  const canned = 'product-9a7b5cf7-d891-44ce-b886-3810d8f6dd12';
  const row = (kind, id, fields) => ({ household_id: household, kind, id, data: { id, ...fields } });
  const data = fromNormalizedRows([
    row('location', freezer, { type: 'custom', customName: 'Gefrierschrank' }),
    row('location', pantry, { type: 'custom', customName: 'Vorrat' }),
    row('product', frozen, { name: 'TK Erbsen', ean: '0001234', categoryId: null,
      defaultLocationId: freezer, stockUnit: 'bags', packSize: 400, packUnit: 'g' }),
    row('product', canned, { name: 'Erbsen in der Dose', ean: '', categoryId: null,
      defaultLocationId: pantry, stockUnit: 'cans', packSize: 200, packUnit: 'g' }),
    row('stock', 'frozen', { productId: frozen, locationId: freezer, closed: 3, opened: 0,
      openedRemaining: null, freezerBoxId: 'freezer-box:a', min: 0 }),
    row('stock', 'canned', { productId: canned, locationId: pantry, closed: 3, opened: 0,
      openedRemaining: null, min: 0 }),
    row('freezer_layout', 'freezer-layout:a', { name: 'Großer TK', levels: 1, rows: 1, columns: 1,
      compartments: [{ id: 'freezer-box:a', name: 'Box A', level: 0, row: 0, column: 0 }] }),
    row('meal', 'stew', { name: 'Fixture stew', date: '2026-01-01', portions: 0, small: 0,
      ingredients: [], recipeIngredients: [{ name: 'Grüne Erbsen', qty: 400, unit: 'g' }] })
  ], household);
  const meal = data.freezerMeals[0];
  const assign = vi.fn(async request => planRecipeStockAssignment(data, request).ingredients);
  render(<RecipeStockAssignment meal={meal} index={0} stock={selectResolvedStock(data)}
    freezerLocations={data.freezerLayouts} onAssign={assign}/>);
  fireEvent.click(screen.getByRole('button', { name: /Aus Vorrat auswählen/ }));
  const list = within(screen.getByRole('group', { name: 'Passende Produkte' }));
  expect(list.getByRole('group', { name: 'Vorrat' }).textContent).toContain('Erbsen in der Dose');
  expect(list.getByRole('group', { name: 'TK' }).textContent).toContain('Großer TK · Box A');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'TK erbsen' } });
  expect(screen.queryByRole('radio', { name: /Dose/ })).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: /TK Erbsen.*Box A/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Für dieses Rezept verwenden' }));
  expect(assign).toHaveBeenCalledExactlyOnceWith({ mealId: meal.id, index: 0,
    expectedIngredients: meal.recipeIngredients, stockId: 'frozen' });
  await expect(assign.mock.results[0].value).resolves.toEqual([
    { ...meal.recipeIngredients[0], stockId: 'frozen', productId: frozen, productEan: '0001234' }
  ]);
  const larger = { ...meal, recipeIngredients: [{ ...meal.recipeIngredients[0], qty: 600 }] };
  const draft = { mealId: meal.id, index: 0, expectedIngredients: larger.recipeIngredients,
    allocations: [{ stockId: 'canned', qty: 200 }, { stockId: 'frozen', qty: 400 }] };
  const snapshot = { ...data, freezerMeals: [larger] };
  const before = structuredClone(snapshot);
  const split = planRecipeStockAssignment(snapshot, draft);
  expect(split.ingredients.map(i => i.productId)).toEqual([canned, frozen]);
  expect(snapshot).toEqual(before);
  expect(() => planRecipeStockAssignment(data, draft)).toThrow(/geändert/);
  expect(data.stock[0].closed).toBe(3);
});
