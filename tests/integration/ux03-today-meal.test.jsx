import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { TodayMeal } from '../../src/features/dashboard/TodayMeal.jsx';
import { renderApp, state, isoDay } from '../helpers.jsx';

const panel = () => within(screen.getByRole('region', { name: 'Heute auf dem Tisch' }));
const plan = (date, overrides = {}) => ({
  id: `plan:${date}`, date, mealId: 'm1', mealName: 'Linsen', portions: 2, done: false, ...overrides
});

describe('UX-03: today meal panel', () => {
  it('ignores future meals and opens the existing picker for today without writing data', () => {
    renderApp({ plan: [plan(isoDay(1))] }, 'Übersicht');
    const before = state();
    expect(panel().getByText('Noch nichts geplant')).toBeTruthy();
    fireEvent.click(panel().getByRole('button', { name: 'Essen für heute planen' }));
    expect(screen.getByText('Speichern')).toBeTruthy();
    expect(state()).toEqual(before);
  });

  it('shows the actual plan and updates it through the existing picker', () => {
    renderApp({ plan: [plan(isoDay(0))] }, 'Übersicht');
    expect(panel().getByRole('heading', { name: 'Linsen' })).toBeTruthy();
    expect(panel().getByText('Geplante Portionen: 2')).toBeTruthy();
    expect(state().freezerMeals.find(meal => meal.id === 'm1').portions).toBe(3);
    fireEvent.click(panel().getByRole('button', { name: 'Heutiges Essen ändern' }));
    fireEvent.click(screen.getByText('Gulasch', { selector: 'b' }).closest('button'));
    fireEvent.click(screen.getByText('Speichern'));
    expect(panel().getByRole('heading', { name: 'Gulasch' })).toBeTruthy();
    expect(state().plan).toHaveLength(1);
    expect(state().plan[0]).toMatchObject({ date: isoDay(0), mealId: 'm2', done: false });
  });

  it('uses the current recipe name and only its supplied signed photo', () => {
    render(<TodayMeal date="2026-12-13" entry={plan('2026-12-13')}
      meals={[{ id: 'm1', name: 'Test recipe', photoPath: 'fixture/photo.png' }]}
      fileUrls={{ 'fixture/photo.png': 'https://example.invalid/signed.png' }} onPlan={vi.fn()}/>);
    expect(panel().getByRole('heading', { name: 'Test recipe' })).toBeTruthy();
    expect(document.querySelector('.dashboard-today img').getAttribute('src')).toBe('https://example.invalid/signed.png');
  });

  it('uses the compact layout when no meal is planned or no photo URL is available', () => {
    const props = { date: '2026-12-13', meals: [{ id: 'm1', name: 'Linsen', photoPath: 'fixture/photo.png' }],
      fileUrls: {}, onPlan: vi.fn() };
    const { rerender } = render(<TodayMeal {...props}/>);
    const region = () => screen.getByRole('region', { name: 'Heute auf dem Tisch' });
    const expectCompact = () => {
      expect(region().classList.contains('dashboard-today--with-photo')).toBe(false);
      expect(region().querySelector('.dashboard-today-visual')).toBeNull();
      expect(region().querySelector('.dashboard-today-icon').getAttribute('aria-hidden')).toBe('true');
    };
    expectCompact();
    rerender(<TodayMeal {...props} entry={plan(props.date)}/>);
    expect(panel().getByRole('heading', { name: 'Linsen' })).toBeTruthy();
    expectCompact();
    rerender(<TodayMeal {...props} entry={plan(props.date)} fileUrls={{ 'fixture/photo.png': 'https://example.invalid/signed.png' }}/>);
    expect(region().classList.contains('dashboard-today--with-photo')).toBe(true);
    expect(region().querySelector('.dashboard-today-visual img')).toBeTruthy();
    expect(region().querySelector('.dashboard-today-icon')).toBeNull();
    rerender(<TodayMeal {...props} entry={plan(props.date)}/>);
    expectCompact();
  });

  it('preserves the historical plan name and warns when the recipe is missing', () => {
    const onPlan = vi.fn();
    render(<TodayMeal date="2026-12-13" entry={plan('2026-12-13')} meals={[]}
      fileUrls={{}} onPlan={onPlan}/>);
    expect(panel().getByRole('heading', { name: 'Linsen' })).toBeTruthy();
    expect(panel().getByText('Das geplante Gericht ist nicht mehr verfügbar.')).toBeTruthy();
    expect(document.querySelector('.dashboard-today img')).toBeNull();
    fireEvent.click(panel().getByRole('button', { name: 'Heutiges Essen ändern' }));
    expect(onPlan).toHaveBeenCalledWith('2026-12-13');
  });

  it('disables the action while blocked and never invokes the planner', () => {
    const onPlan = vi.fn();
    render(<TodayMeal date="2026-12-13" meals={[]} fileUrls={{}} disabled onPlan={onPlan}/>);
    const button = panel().getByRole('button', { name: 'Essen für heute planen' });
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onPlan).not.toHaveBeenCalled();
  });
});
