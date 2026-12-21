import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { FreezerView } from '../../src/features/freezer/FreezerView.jsx';
import { createFreezerActions } from '../../src/features/freezer/freezerActions.js';
import { CookingCompletionDialog } from '../../src/features/cooking-mode/CookingCompletionDialog.jsx';
import { createFreezerLayout } from '../../src/features/freezer/freezerLayoutRules.js';
import { i18n } from '../../src/i18n/index.js';

const { t } = i18n.forLocale('es');
afterEach(cleanup);

function setup(freezerView, layouts, meal, openRecipes = {}) {
  const runInventoryWorkflow = vi.fn();
  const actions = createFreezerActions({ supabase: {}, dataRef: { current: { storageVersion: 2, freezerMeals: [meal], freezerLayouts: layouts } },
    runInventoryWorkflow, setMessage: vi.fn(), t });
  render(<FreezerView t={t} totalPortions={meal.portions} freezerView={freezerView} unifiedPortions
    addMealPortion={actions.addMealPortion} takeMeal={actions.takeMeal} onTransferPortions={actions.transferPortions}
    showMealForm={false} layouts={layouts} stock={[]} meals={[meal]} mealsView={[meal]}
    searchBox={() => null} mealStatus="all" mealCat="" mealSort="new" isEditing={() => false}
    fileUrls={{}} plannedByMeal={{}} openRecipes={openRecipes}/>);
  return runInventoryWorkflow;
}

test('freezer stock shows the old mixed inventory as one total with one add/take control', () => {
  const meal = { id: 'fixture-soup', name: 'Sopa de prueba', date: '2026-01-08', portions: 3, small: 2,
    location: 'Large freezer', box: '', ingredients: [] };
  const rpc = setup('stock', [], meal, { [JSON.stringify(['unassigned', meal.id])]: true });
  const card = within(screen.getByText(meal.name).closest('.meal-card'));
  expect(card.getByText('3')).toBeTruthy();
  expect(card.queryByTitle(t('freezer.actions.takeSmallHint'))).toBeNull();
  expect(card.queryByTitle(t('freezer.actions.addSmallHint'))).toBeNull();
  fireEvent.click(card.getByRole('button', { name: t('freezer.actions.addOne') }));
  fireEvent.click(card.getByRole('button', { name: t('freezer.actions.takeOne') }));
  expect(rpc.mock.calls).toEqual([
    ['adjust_normalized_freezer_portion', { mealId: meal.id, size: 'any', delta: 1 }],
    ['adjust_normalized_freezer_portion', { mealId: meal.id, size: 'any', delta: -1 }]
  ]);
});

test('the v2 freezer plan transfers one selected total even for a historical mixed batch', () => {
  const first = createFreezerLayout({ name: 'Congelador A', levels: 1, rows: 1, columns: 1 });
  const second = createFreezerLayout({ name: 'Congelador B', levels: 1, rows: 1, columns: 1 });
  const meal = { id: 'fixture-soup', name: 'Sopa de prueba', date: '2026-01-08', portions: 3, small: 2,
    location: first.name, box: first.compartments[0].id, ingredients: [] };
  const rpc = setup('layout', [first, second], meal);
  fireEvent.click(screen.getByRole('button', { name: t('freezer.layout.totalTileMove', { name: meal.name, portions: 3 }) }));
  const move = within(screen.getByRole('form', { name: t('freezer.layout.moveMeal') }));
  expect(move.queryByRole('button', { name: t('freezer.layout.decrement', { label: t('freezer.layout.moveSmall') }) })).toBeNull();
  fireEvent.click(move.getByRole('button', { name: t('freezer.layout.decrement', { label: t('freezer.form.total') }) }));
  fireEvent.click(move.getByRole('button', { name: second.name }));
  fireEvent.click(move.getByRole('button', { name: t('freezer.location.chooseNamedBox', { name: second.compartments[0].name }) }));
  fireEvent.click(move.getByRole('button', { name: t('common.actions.save') }));
  expect(rpc).toHaveBeenCalledExactlyOnceWith('transfer_normalized_freezer_portions', {
    id: meal.id, total: 2, source: { location: first.name, box: first.compartments[0].id },
    destination: { location: second.name, box: second.compartments[0].id },
    expectedLocations: [{ location: first.name, box: first.compartments[0].id, medium: 1, small: 2 }]
  }, expect.any(Function));
});

test('the v2 cooking completion asks for one frozen count, separate from prepared servings', () => {
  const onConfirm = vi.fn();
  render(<CookingCompletionDialog t={t} mealName="Sopa" requiresYield servings={4} unifiedPortions
    onClose={vi.fn()} onConfirm={onConfirm}/>);
  expect(screen.queryByLabelText(t('recipes.completion.small'))).toBeNull();
  fireEvent.change(screen.getByLabelText(t('recipes.completion.frozenCount')), { target: { value: '2' } });
  fireEvent.click(screen.getByRole('button', { name: t('recipes.cook.next') }));
  expect(onConfirm).toHaveBeenCalledExactlyOnceWith({ cookedServings: 4, medium: 2, small: 0 });
});
