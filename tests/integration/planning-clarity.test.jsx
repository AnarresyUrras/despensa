import { expect, test } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import { i18n } from '../../src/i18n/index.js';
import { localePreferenceKey } from '../../src/i18n/localePreference.js';
import { renderApp, state, goTab, click } from '../helpers.jsx';

const unused = { id: 'm1', name: 'Fictional unused recipe', category: 'Suppe', portions: 0, small: 0,
  date: '2026-01-01', recipeServings: 4, recipeIngredients: [{ name: 'Carrot', qty: 100, unit: 'g' }], recipeSteps: ['Cook carrots'] };
const prepared = { ...unused, id: 'm2', name: 'Fictional prepared dish', portions: 3, recipeSteps: ['Cook again'] };

test.each([
  ['de','Kochen planen','Kochplan für die Woche','Essen für heute planen','Essensplan'],
  ['es','Planificar cocción','Plan de cocina semanal','Planificar comida de hoy','Plan de comidas'],
  ['en','Schedule cooking','Weekly cooking plan','Plan today’s meal','Meal plan']
])('in %s recipe scheduling and ready-meal reservations use separate actions and records', async (locale, scheduleCooking, cookingHeading, planToday, mealHeading) => {
  const { t } = i18n.forLocale(locale);
  localStorage.setItem(localePreferenceKey(null), locale);
  renderApp({ freezerMeals: [unused, prepared], cooks: [], plan: [] }, t('shell.nav.recipes'));
  const detail = () => within(screen.getByRole('article', { name: t('recipes.library.detail') }));
  click(screen.getByRole('button', { name: /Fictional unused recipe/u }));
  const before = state();
  click(detail().getByRole('button', { name: scheduleCooking, exact: true }));
  const slotPicker = within(screen.getByRole('region', { name: t('recipes.library.chooseSlot') }));
  expect(detail().getByRole('heading', { name: unused.name })).toBeTruthy();
  expect(state()).toEqual(before);
  click(slotPicker.getByRole('button', { name: t('recipes.library.emptySlot', { slot: 2, name: '' }) }));
  await waitFor(() => expect(state().cooks).toEqual([expect.objectContaining({ slot: 2, mealId: unused.id })]));
  const scheduled = state();
  expect(scheduled.plan).toEqual([]);
  expect(scheduled.stock).toEqual(before.stock);
  expect(scheduled.freezerMeals).toEqual(before.freezerMeals);
  expect(detail().getByRole('heading', { name: unused.name })).toBeTruthy();

  goTab(t('shell.nav.home'));
  const cooking = screen.getByRole('region', { name: cookingHeading });
  expect(within(cooking).getByText(t('recipes.weekly.planHelp'))).toBeTruthy();
  expect(within(cooking).getByText(unused.name)).toBeTruthy();
  expect(screen.getByRole('region', { name: mealHeading })).toBeTruthy();
  click(screen.getByRole('button', { name: planToday, exact: true }));
  const planner = within(screen.getByRole('dialog'));
  expect(planner.queryByRole('button', { name: /Fictional unused recipe/u })).toBeNull();
  click(planner.getByRole('button', { name: /Fictional prepared dish/u }));
  click(planner.getByRole('button', { name: t('mealPlan.picker.save'), exact: true }));
  await waitFor(() => expect(state().plan).toEqual([expect.objectContaining({ mealId: prepared.id, done: false })]));
  expect(state().cooks).toEqual(scheduled.cooks);
  expect(state().freezerMeals).toEqual(before.freezerMeals);
  expect(state().stock).toEqual(before.stock);
});
