import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { FreezerView } from '../../src/features/freezer/FreezerView.jsx';
import { createFreezerActions } from '../../src/features/freezer/freezerActions.js';
import { i18n } from '../../src/i18n/index.js';

const { t } = i18n.forLocale('es');
afterEach(cleanup);

test('the v2 freezer card adds portions to an empty recipe without recooking', () => {
  const meal = { id: 'fixture-soup', name: 'Sopa de prueba', date: '2026-01-08', portions: 0, small: 0,
    location: 'Large freezer', box: '', ingredients: [] };
  const existing = { ...meal, id: 'fixture-stew', name: 'Guiso de prueba', portions: 4, small: 1 };
  const meals = [meal, existing];
  const runInventoryWorkflow = vi.fn();
  const adjustInventory = vi.fn();
  const actions = createFreezerActions({ supabase: {}, dataRef: { current: { storageVersion: 2, freezerMeals: meals } },
    runInventoryWorkflow, adjustInventory, t });
  const recookMeal = vi.fn();
  const openRecipes = Object.fromEntries([['empty', meal.id], ['unassigned', existing.id]].map(key => [JSON.stringify(key), true]));
  render(<FreezerView t={t} totalPortions={4} freezerView="stock" addMealPortion={actions.addMealPortion}
    takeMeal={actions.takeMeal} recookMeal={recookMeal} allowManualAddToEmpty
    showMealForm={false} layouts={[]} stock={[]} meals={meals} mealsView={meals}
    searchBox={() => null} mealStatus="all" mealCat="" mealSort="new" isEditing={() => false}
    fileUrls={{}} plannedByMeal={{}} openRecipes={openRecipes}/>);
  const emptyCard = within(screen.getByText(meal.name).closest('.meal-card'));
  expect(emptyCard.getByRole('button', { name: t('freezer.actions.recook') })).toBeTruthy();
  expect(emptyCard.queryByRole('button', { name: t('freezer.actions.takeOne') })).toBeNull();
  fireEvent.click(emptyCard.getByTitle(t('freezer.actions.addSmallHint')));
  expect(runInventoryWorkflow).toHaveBeenLastCalledWith('adjust_normalized_freezer_portion',
    { mealId: meal.id, size: 'S', delta: 1 });
  const stockedCard = within(screen.getByText(existing.name).closest('.meal-card'));
  fireEvent.click(stockedCard.getByTitle(t('freezer.actions.takeMediumHint')));
  expect(runInventoryWorkflow).toHaveBeenLastCalledWith('adjust_normalized_freezer_portion',
    { mealId: existing.id, size: 'M', delta: -1 });
  expect(recookMeal).not.toHaveBeenCalled();
  expect(adjustInventory).not.toHaveBeenCalled();
});
