import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { DashboardAlerts } from '../../src/features/dashboard/DashboardAlerts.jsx';
import { renderApp, state, isoDay } from '../helpers.jsx';

const alerts = () => within(screen.getByRole('region', { name: 'Läuft bald ab' }));
const item = (id, name, offset, extra = {}) => ({
  id, name, expiry: isoDay(offset), closed: 1, opened: 0,
  unit: 'Packungen', location: 'Schrank 1', ...extra
});

describe('UX-03: dashboard alerts', () => {
  it('displays the actual expiry range, existing severity and quantities', () => {
    renderApp({ stock: [
      item('later', 'Later', 14), item('past', 'Past', -2, { closed: 2, opened: 1 }),
      item('today', 'Today', 0), item('soon', 'Soon', 3), item('future', 'Future', 15),
      item('empty', 'Empty', 1, { closed: 0 })
    ] }, 'Übersicht');
    const rows = alerts().getAllByRole('listitem');
    expect(rows.map(row => row.querySelector('b').textContent)).toEqual(['Past', 'Today', 'Soon', 'Later']);
    expect(rows.map(row => row.dataset.severity)).toEqual(['danger', 'danger', 'danger', 'warning']);
    expect(within(rows[0]).getByText('abgelaufen (2 T.)')).toBeTruthy();
    expect(rows[0].textContent).toContain('3 Packungen');
    expect(within(rows[1]).getByText('läuft heute ab')).toBeTruthy();
    expect(within(rows[2]).getByText('noch 3 T.')).toBeTruthy();
    expect(within(rows[3]).getByText('noch 14 T.')).toBeTruthy();
  });

  it('uses the real minimum stock count including zero stock, not the expiry count', () => {
    renderApp({ stock: [
      item('a', 'Below', 90, { min: 2 }),
      item('b', 'Empty', 90, { closed: 0, min: 1 }),
      item('c', 'Enough', 90, { min: 1 }),
      item('d', 'No minimum', 90, { closed: 0, min: 0 })
    ] }, 'Übersicht');
    expect(alerts().getByText('2 Produkte unter Mindestbestand')).toBeTruthy();
    expect(alerts().getByText('In den nächsten 14 Tagen läuft nichts ab.')).toBeTruthy();
  });

  it('provides a truthful empty state without an unnecessary action', () => {
    render(<DashboardAlerts expiring={[]} lowCount={0} onNavigate={vi.fn()}/>);
    expect(alerts().getByText('In den nächsten 14 Tagen läuft nichts ab.')).toBeTruthy();
    expect(alerts().queryByRole('button')).toBeNull();
    expect(alerts().queryByText(/unter Mindestbestand/)).toBeNull();
  });

  it('opens the existing pantry without changing household data', () => {
    renderApp({ stock: [item('a', 'Below', 90, { min: 2 })] }, 'Übersicht');
    expect(alerts().getByText('1 Produkt unter Mindestbestand')).toBeTruthy();
    const before = state();
    fireEvent.click(alerts().getByRole('button', { name: 'Vorrat ansehen' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Vorrat' })).toBeTruthy();
    expect(state()).toEqual(before);
  });

  it('respects the navigation guard', () => {
    const onNavigate = vi.fn();
    render(<DashboardAlerts expiring={[item('a', 'Test', 1)]} lowCount={0} navigationDisabled onNavigate={onNavigate}/>);
    const button = alerts().getByRole('button', { name: 'Vorrat ansehen' });
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onNavigate).not.toHaveBeenCalled();
  });
});
