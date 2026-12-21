import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PlanPicker } from '../../src/features/meal-planning/PlanPicker.jsx';
import { MealPlanView } from '../../src/features/meal-planning/MealPlanView.jsx';
import { createPlanActions } from '../../src/features/meal-planning/planActions.js';
import { i18n } from '../../src/i18n/index.js';

const { t } = i18n.forLocale('es');
const day = '2027-01-19';
const nextDay = '2027-01-20';
const meal = { id: 'm1', name: 'Sopa de prueba', date: '2027-01-01', portions: 3 };
const before = { id: 'plan:' + day, date: day, mealId: meal.id, mealName: meal.name, portions: 1, done: false };
const scope = rows => {
  const update = vi.fn();
  const runInventoryWorkflow = vi.fn();
  const setMessage = vi.fn();
  const dataRef = { current: { storageVersion: 2, plan: rows, freezerMeals: [meal] } };
  const actions = createPlanActions({ dataRef, days: [day, nextDay], planByDate: Object.fromEntries(rows.map(row => [row.date, row])),
    update, runInventoryWorkflow, setMessage, t });
  return { actions, update, runInventoryWorkflow, setMessage, dataRef };
};
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test('creates a dated reservation with an empty expectation and refuses occupied dates', () => {
  const { actions, update, runInventoryWorkflow, setMessage, dataRef } = scope([]);
  const done = vi.fn();
  actions.savePlan(day, meal.id, 2, done, true, null);
  expect(runInventoryWorkflow).toHaveBeenCalledExactlyOnceWith('set_normalized_dated_meal_plan',
    { date: day, mealId: meal.id, portions: 2, expected: null }, done);
  dataRef.current.plan = [before];
  expect(actions.savePlan(day, meal.id, 2, done, true, null)).toBe(false);
  expect(setMessage).toHaveBeenCalledWith(t('mealPlan.validation.occupied'));
  expect(update).not.toHaveBeenCalled();
});

test('the picker submits the original version after a cross-session update', () => {
  const { actions, update, runInventoryWorkflow } = scope([before]);
  const props = { t, day, meals: [meal], availableOf: () => 3, fileUrls: {}, expiring: [], unifiedPortions: true,
    onSave: (id, count, date, isNew, original) => actions.savePlan(date, id, count, undefined, isNew, original),
    onRemove: original => actions.removePlan(day, undefined, original) };
  const ui = render(<PlanPicker {...props} current={before}/>);
  ui.rerender(<PlanPicker {...props} current={{ ...before, portions: 3, reservationToken: 'peer-change' }}/>);
  fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '2' } });
  fireEvent.click(screen.getByRole('button', { name: t('mealPlan.picker.save') }));
  expect(runInventoryWorkflow).toHaveBeenLastCalledWith('set_normalized_dated_meal_plan',
    { date: day, mealId: meal.id, portions: 2, expected: before }, undefined);
  fireEvent.click(screen.getByRole('button', { name: t('mealPlan.remove') }));
  expect(runInventoryWorkflow).toHaveBeenLastCalledWith('set_normalized_dated_meal_plan',
    { date: day, mealId: null, portions: null, expected: before }, undefined);
  expect(update).not.toHaveBeenCalled();
});

test('suggests only the next unplanned date and leaves the current snapshot intact', () => {
  vi.stubGlobal('confirm', vi.fn(() => true));
  const { actions, update, runInventoryWorkflow, dataRef } = scope([before]);
  actions.fillPlan();
  expect(runInventoryWorkflow).toHaveBeenCalledExactlyOnceWith('set_normalized_dated_meal_plan',
    { date: nextDay, mealId: meal.id, portions: 2, expected: null }, expect.any(Function));
  expect(dataRef.current.plan).toEqual([before]);
  expect(update).not.toHaveBeenCalled();
});

test('the v2 calendar explains the activation policy without using legacy copy', () => {
  render(<MealPlanView t={t} days={[day]} planByDate={{ [day]: { ...before, done: true } }}
    meals={[meal]} fileUrls={{}} reservationsOnly/>);
  expect(screen.getByText(t('mealPlan.reservationsOnly'))).toBeTruthy();
  expect(screen.queryByText(t('mealPlan.deductionDesktop'))).toBeNull();
  expect(screen.queryByRole('button', { name: /Quitar/ })).toBeNull();
});

test('shows an unprocessed past plan and lets the user release the reservation', () => {
  const removePlan = vi.fn();
  render(<MealPlanView t={t} days={[nextDay]} todayDate={nextDay} planByDate={{ [day]: before }}
    meals={[meal]} fileUrls={{}} reservationsOnly removePlan={removePlan}/>);
  fireEvent.click(screen.getByText(t('mealPlan.pendingPast')));
  fireEvent.click(screen.getByText(t('mealPlan.remove')));
  expect(removePlan).toHaveBeenCalledExactlyOnceWith(day);
});
