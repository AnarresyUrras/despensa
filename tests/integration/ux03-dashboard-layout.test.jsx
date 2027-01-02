import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { DashboardView } from '../../src/features/dashboard/DashboardView.jsx';
import { renderApp, state } from '../helpers.jsx';

describe('UX-03 dashboard composition', () => {
  it('keeps actionable sections in logical DOM order without duplicating them', () => {
    renderApp({}, 'Übersicht');
    const page = document.querySelector('.dashboard-page');
    const headings = within(page).getAllByRole('heading', { level: 2 });
    expect(headings.map(heading => heading.textContent.trim())).toEqual([
      'Heute auf dem Tisch', 'Kochplan für die Woche', 'Läuft bald ab', 'Offene Einkaufsliste', 'Essensplan'
    ]);
    expect(within(page).getAllByRole('region', { name: 'Läuft bald ab' })).toHaveLength(1);
    expect(within(page).getAllByRole('region', { name: 'Offene Einkaufsliste' })).toHaveLength(1);
    expect(within(page).getByRole('list', { name: 'Essensplan nach Tagen' }).children).toHaveLength(1);
    expect(within(page).getAllByRole('article')).toHaveLength(2);
  });

  it('keeps planning controls disabled without disabling read-only navigation', () => {
    const onNavigate = vi.fn();
    const onPlan = vi.fn();
    render(<DashboardView editingDisabled onNavigate={onNavigate}
      stockCount={0} totalStockUnits={0} lowCount={0} totalPortions={0}
      availableMealCount={0} mealCount={0} catalogCount={0} shopping={[]} expiring={[]}
      days={['2026-12-13']} planByDate={{}} meals={[]} fileUrls={{}}
      cookBySlot={{}} needs={{ byStock: new Map() }} fillPlan={vi.fn()} setPickerDay={onPlan}
      setCookPicker={vi.fn()}/>);
    for (const name of ['Kochplan für die Woche', 'Essensplan']) {
      const planning = screen.getByRole('group', { name, exact: true });
      expect(planning.disabled).toBe(true);
      expect(within(planning).getAllByRole('button').every(button => button.matches(':disabled'))).toBe(true);
    }
    expect(screen.getByRole('button', { name: 'Essen für heute planen' }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Essen für heute planen' }));
    expect(onPlan).not.toHaveBeenCalled();
    const shopping = screen.getByRole('button', { name: 'Einkaufsliste öffnen' });
    expect(shopping.matches(':disabled')).toBe(false);
    fireEvent.click(shopping);
    expect(onNavigate).toHaveBeenCalledWith('shopping');
  });

  it('blocks the today action when another dashboard workflow is open', () => {
    const onPlan = vi.fn();
    render(<DashboardView quickActionsDisabled onNavigate={vi.fn()}
      stockCount={0} totalStockUnits={0} lowCount={0} totalPortions={0}
      availableMealCount={0} mealCount={0} catalogCount={0} shopping={[]} expiring={[]}
      days={['2026-12-13']} planByDate={{}} meals={[]} fileUrls={{}}
      cookBySlot={{}} needs={{ byStock: new Map() }} fillPlan={vi.fn()} setPickerDay={onPlan}
      setCookPicker={vi.fn()}/>);
    const button = screen.getByRole('button', { name: 'Essen für heute planen' });
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onPlan).not.toHaveBeenCalled();
  });

  it('retains the savings tip and leaves household data unchanged on dashboard render', () => {
    renderApp({}, 'Übersicht');
    const before = state();
    expect(screen.getByText('Spartipp')).toBeTruthy();
    const shopping = screen.getByRole('button', { name: 'Einkaufsliste öffnen' });
    fireEvent.click(shopping);
    expect(state()).toEqual(before);
  });
});
