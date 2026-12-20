import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { MealPlanView } from '../../src/features/meal-planning/MealPlanView.jsx';
import { PlanPicker } from '../../src/features/meal-planning/PlanPicker.jsx';
import { createPlanActions } from '../../src/features/meal-planning/planActions.js';
import { createI18n, createLocaleFormatters } from '../../src/i18n/index.js';
import { de } from '../../src/i18n/locales/de.js';

const en = { mealPlan: {
  heading: 'Meal plan',
  portions: { one: '{amount} serving', other: '{amount} servings' },
  addDate: 'Plan a meal for {date}',
  'picker.close': 'Close meal picker',
  'picker.available': '{amount} available',
  'validation.occupied': 'That day already has a meal.'
} };
const locale = {
  t: createI18n({ de, en }, { strict: true }).forLocale('en-US').t,
  formats: createLocaleFormatters('en-US')
};
const past = '2026-03-04';
const day = '2026-03-05';
const meal = Object.freeze({ id: 'm1', name: 'User meal {date}', category: 'User category', date: past, portions: 3 });

test('planner localizes dates, controls and serving counts without changing the saved meal or date', () => {
  const setPickerDay = vi.fn();
  const entry = Object.freeze({ mealId: meal.id, portions: 1, done: true });
  render(<MealPlanView {...locale} days={[past, day]} todayDate={day}
    planByDate={{ [past]: entry }} meals={[meal]} fileUrls={{}} setPickerDay={setPickerDay}/>);
  const region = within(screen.getByRole('region', { name: 'Meal plan' }));
  expect(region.getByText('1 serving')).toBeTruthy();
  expect(region.getByText('Bereits abgebucht')).toBeTruthy();
  expect(region.getByText(meal.name)).toBeTruthy();
  expect(region.getByText(locale.formats.formatWeekdayDate(past)).dateTime).toBe(past);
  fireEvent.click(region.getByRole('button', { name: 'Plan a meal for ' + locale.formats.formatWeekdayDate(day) }));
  expect(setPickerDay).toHaveBeenCalledExactlyOnceWith(day);
});

test('picker localizes controls and occupied-date validation while passing canonical values to save', () => {
  const save = vi.fn();
  const props = { ...locale, day, todayDate: past, meals: [meal], availableOf: () => 3,
    fileUrls: {}, expiring: [], onSave: save };
  const { rerender } = render(<PlanPicker {...props} occupiedDates={[day]}/>);
  expect(screen.getByRole('button', { name: 'Close meal picker' })).toBeTruthy();
  expect(screen.getByRole('status').textContent).toBe('That day already has a meal.');
  fireEvent.click(screen.getByRole('button', { name: /User meal/ }));
  expect(screen.getByText('3 available')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
  expect(save).not.toHaveBeenCalled();
  rerender(<PlanPicker {...props}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
  expect(save).toHaveBeenCalledExactlyOnceWith(meal.id, 2, day, true);
});

test('a concurrent occupied date produces the same localized notice with no mutation', () => {
  const plan = Object.freeze([Object.freeze({ date: day, id: 'plan:' + day })]);
  const setMessage = vi.fn();
  const update = vi.fn();
  const actions = createPlanActions({ t: locale.t, dataRef: { current: { plan } }, setMessage, update });
  expect(actions.savePlan(day, meal.id, 2, vi.fn(), true)).toBe(false);
  expect(update).not.toHaveBeenCalled();
  expect(setMessage).toHaveBeenCalledExactlyOnceWith('That day already has a meal.');
});
