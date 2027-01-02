import { expect, test, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QuickMealDays } from '../../src/features/dashboard/QuickMealDays.jsx';
import { createLocaleFormatters, i18n } from '../../src/i18n/index.js';
import { addDays } from '../../src/utils/dates.js';
import { renderApp, state, isoDay } from '../helpers.jsx';
import { localePreferenceKey } from '../../src/i18n/localePreference.js';

const todayPlan = date => ({ id: 'plan:' + date, date, mealId: 'm1', mealName: 'Linsen', portions: 2, done: false });
const quickGroup = () => screen.getByRole('group', { name: 'Weitere Tage planen', exact: true });
const dayButton = date => quickGroup().querySelector('[data-date="' + date + '"]');

test('choose tomorrow and a later weekday directly while preserving today, stock and cancellation', () => {
  const today = isoDay(0), tomorrow = isoDay(1), later = isoDay(4), cancelled = isoDay(6);
  renderApp({ plan: [todayPlan(today)] }, 'Übersicht');
  const before = state();
  expect(within(quickGroup()).getAllByRole('button')).toHaveLength(8);
  expect(dayButton(today)).toBeNull();
  const open = date => {
    fireEvent.click(dayButton(date));
    const picker = within(screen.getByRole('dialog'));
    expect(picker.getByLabelText('Datum').value).toBe(date);
    return picker;
  };
  let picker = open(tomorrow);
  expect(state()).toEqual(before);
  fireEvent.click(picker.getByRole('button', { name: /Gulasch/u }));
  fireEvent.click(picker.getByRole('button', { name: 'Speichern' }));
  expect(state().plan).toEqual([before.plan[0], expect.objectContaining({ date: tomorrow, mealId: 'm2', done: false })]);
  expect(state().freezerMeals).toEqual(before.freezerMeals);
  expect(state().stock).toEqual(before.stock);
  picker = open(later);
  fireEvent.click(picker.getByRole('button', { name: /Gulasch/u }));
  fireEvent.click(picker.getByRole('button', { name: 'Speichern' }));
  expect(state().plan).toEqual([before.plan[0], expect.objectContaining({ date: tomorrow, mealId: 'm2', done: false }),
    expect.objectContaining({ date: later, mealId: 'm2', done: false })]);
  expect(state().freezerMeals).toEqual(before.freezerMeals);
  expect(state().stock).toEqual(before.stock);
  expect(dayButton(tomorrow).getAttribute('data-planned')).toBe('true');
  expect(dayButton(tomorrow).getAttribute('aria-label')).toContain('Gulasch');
  const after = state();
  picker = open(cancelled);
  fireEvent.click(picker.getByRole('button', { name: 'Essensplanung schließen' }));
  expect(state()).toEqual(after);

  // The chosen occupied date goes to the existing edit path, not a new
  // date or an implicit overwrite. No change until explicit Save.
  fireEvent.click(dayButton(tomorrow));
  picker = within(screen.getByRole('dialog'));
  expect(picker.queryByLabelText('Datum')).toBeNull();
  expect(picker.getByRole('button', { name: /Gulasch/u }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(picker.getByRole('button', { name: 'Essensplanung schließen' }));
  expect(state()).toEqual(after);
});

test.each([['de','Weitere Tage planen'],['es','Planificar otros días'],['en','Plan other days']])(
  'the %s quick horizon has localized exact dates across a year boundary, safe arbitrary date and immutable completed entries',
  (locale, title) => {
    const formats = createLocaleFormatters(locale), { t } = i18n.forLocale(locale);
    const todayDate = '2026-12-30';
    const completeDate = '2027-01-01', occupiedBeyond = addDays(todayDate, 8), freeBeyond = addDays(todayDate, 9);
    const planByDate = {
      [completeDate]: { ...todayPlan(completeDate), done: true },
      [occupiedBeyond]: todayPlan(occupiedBeyond)
    };
    const onPlan = vi.fn();
    render(<QuickMealDays {...{todayDate,planByDate,onPlan,t,formats}} meals={[]} reservationsOnly/>);
    const group = screen.getByRole('group', { name: title, exact: true });
    const dates = [...group.querySelectorAll('[data-date]')];
    expect(dates.map(button => button.dataset.date)).toEqual(Array.from({ length: 7 }, (_, index) => addDays(todayDate, index + 1)));
    const newYear = dates.find(button => button.dataset.date === completeDate);
    expect(newYear.disabled).toBe(true);
    expect(newYear.getAttribute('aria-label')).toContain('2027');
    expect(newYear.querySelector('time').dateTime).toBe(completeDate);
    fireEvent.click(newYear);
    expect(onPlan).not.toHaveBeenCalled();
    const free = dates[3];
    fireEvent.click(free);
    expect(onPlan).toHaveBeenCalledExactlyOnceWith(free.dataset.date);
    fireEvent.click(within(group).getByRole('button', { name: t('dashboard.today.otherDay'), exact: true }));
    expect(onPlan).toHaveBeenLastCalledWith(freeBeyond);
  }
);

test('the shortcut guard disables every day and alternate date; an arbitrary date uses existing input without touching today', () => {
  const today = isoDay(0), beyond = isoDay(8);
  const onPlan = vi.fn();
  const { unmount } = render(<QuickMealDays todayDate={today} planByDate={{}} meals={[]} disabled
    t={i18n.forLocale('de').t} formats={createLocaleFormatters('de')} onPlan={onPlan}/>);
  for (const button of within(quickGroup()).getAllByRole('button')) {
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
  }
  expect(onPlan).not.toHaveBeenCalled();
  unmount();
  localStorage.setItem(localePreferenceKey(null), 'de');
  renderApp({ plan: [todayPlan(today)] }, 'Übersicht');
  const before = state();
  fireEvent.click(within(quickGroup()).getByRole('button', { name: 'Anderes Datum', exact: true }));
  const picker = within(screen.getByRole('dialog'));
  expect(picker.getByLabelText('Datum').value).toBe(beyond);
  fireEvent.change(picker.getByLabelText('Datum'), { target: { value: isoDay(15) } });
  fireEvent.click(picker.getByRole('button', { name: /Gulasch/u }));
  fireEvent.click(picker.getByRole('button', { name: 'Speichern' }));
  expect(state().plan).toEqual([before.plan[0], expect.objectContaining({ date: isoDay(15), mealId: 'm2' })]);
  expect(state().stock).toEqual(before.stock);
  expect(state().freezerMeals).toEqual(before.freezerMeals);
});
