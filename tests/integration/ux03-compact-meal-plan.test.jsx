import { describe, it, expect, vi } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import { MealPlanView } from '../../src/features/meal-planning/MealPlanView.jsx';
import { dayLabel } from '../../src/utils/dates.js';
import { renderApp, state, isoDay } from '../helpers.jsx';

const days = Array.from({ length: 10 }, (_, index) => `2026-12-${13 + index}`);
const plan = (date, overrides = {}) => ({
  id: `plan:${date}`, date, mealId: 'm1', mealName: 'Test recipe', portions: 2, done: false, ...overrides
});
const planner = () => within(screen.getByRole('region', { name: /Essensplan · nächste/ }));

function renderPlanner(overrides = {}, disabled = false) {
  const callbacks = { fillPlan: vi.fn(), setPickerDay: vi.fn(), removePlan: vi.fn() };
  render(<fieldset disabled={disabled}><MealPlanView days={days} planByDate={{}} meals={[]}
    fileUrls={{}} {...callbacks} {...overrides}/></fieldset>);
  return callbacks;
}

describe('UX-03 compact ten-day meal plan', () => {
  it('exposes every date in order and identifies only today', () => {
    const { setPickerDay } = renderPlanner();
    const list = planner().getByRole('list', { name: 'Essensplan nach Tagen' });
    const items = within(list).getAllByRole('listitem');
    expect(items.map(item => item.querySelector('time').dateTime)).toEqual(days);
    expect(list.querySelectorAll('[aria-current="date"]')).toHaveLength(1);
    expect(items[0].querySelector('[aria-current="date"]')).toBeTruthy();
    fireEvent.click(planner().getByRole('button', { name: `Essen planen – ${dayLabel(days[9])}` }));
    expect(setPickerDay).toHaveBeenCalledWith(days[9]);
  });

  it('shows current recipe names, actual portions and only provided photos', () => {
    renderPlanner({ planByDate: { [days[0]]: plan(days[0], { portions: 1 }) },
      meals: [{ id: 'm1', name: 'Renamed recipe', photoPath: 'fixture/photo.png' }],
      fileUrls: { 'fixture/photo.png': 'https://example.invalid/signed.png' } });
    expect(planner().getByText('Renamed recipe')).toBeTruthy();
    expect(planner().getByText('1 Portion')).toBeTruthy();
    expect(document.querySelector('.dashboard-plan-entry img').getAttribute('src')).toBe('https://example.invalid/signed.png');
  });

  it('retains the historical name and permits editing and removal if a recipe is missing', () => {
    const date = days[3];
    const { setPickerDay, removePlan } = renderPlanner({ planByDate: { [date]: plan(date) } });
    expect(planner().getByText('Test recipe')).toBeTruthy();
    expect(planner().getByText('Gericht gelöscht')).toBeTruthy();
    expect(document.querySelector('.dashboard-plan-entry img')).toBeNull();
    fireEvent.click(planner().getByRole('button', { name: `Ändern – ${dayLabel(date)}` }));
    fireEvent.click(planner().getByRole('button', { name: `Entfernen – ${dayLabel(date)}` }));
    expect(setPickerDay).toHaveBeenCalledWith(date);
    expect(removePlan).toHaveBeenCalledWith(date);
  });

  it('respects the editing guard for suggestions and all date actions', () => {
    renderPlanner({ planByDate: { [days[2]]: plan(days[2], { done: true }) } }, true);
    expect(planner().getByText('Bereits abgebucht')).toBeTruthy();
    for (const button of planner().getAllByRole('button')) expect(button.matches(':disabled')).toBe(true);
  });

  it('plans and removes the tenth day using the existing application workflow', () => {
    renderApp({}, 'Übersicht');
    const date = isoDay(9);
    const before = state();
    fireEvent.click(planner().getByRole('button', { name: `Essen planen – ${dayLabel(date)}` }));
    expect(state()).toEqual(before);
    fireEvent.click(screen.getByText('Linsen', { selector: 'b' }).closest('button'));
    fireEvent.click(screen.getByText('Speichern'));
    expect(state().plan).toHaveLength(1);
    expect(state().plan[0]).toMatchObject({ date, mealId: 'm1', portions: 2, done: false });
    fireEvent.click(planner().getByRole('button', { name: `Entfernen – ${dayLabel(date)}` }));
    expect(state().plan).toHaveLength(0);
    expect(state().freezerMeals).toEqual(before.freezerMeals);
  });
});
