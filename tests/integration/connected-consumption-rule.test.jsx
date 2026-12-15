import { describe, test, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConnectedConsumptionRule } from '../../src/features/inventory/ConnectedConsumptionRule.jsx';

const product = { id: 'food', name: 'Testfutter', unit: 'Dosen' };
const row = { household_id: 'home', stock_id: 'food', revision: 'r1', stock_unit: 'Dosen', processed_occurrences: 0,
  start_date: '2026-01-01', quantity: 2, interval_count: 1, interval_unit: 'day', minimum_stock: 12, enabled: true, notifications_enabled: true };
function setup(data = row, available = true) {
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data, error: null }) };
  const client = { from: vi.fn().mockReturnValue(query), rpc: vi.fn() };
  const view = render(<ConnectedConsumptionRule client={client} householdId="home" product={product} available={available}/>);
  return { client, query, view };
}
const toggle = () => screen.getByRole('button', { name: 'Automatischer Verbrauch: Testfutter' });

describe('PET-01 confirmed consumption summary', () => {
  test('loads the confirmed rule, starts collapsed, and never saves from the card', async () => {
    const { client } = setup();
    await screen.findByRole('button', { name: 'Automatischer Verbrauch: Testfutter' });
    const panel = document.getElementById(toggle().getAttribute('aria-controls'));
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(panel.hidden).toBe(true);
    fireEvent.click(toggle());
    expect(panel.hidden).toBe(false);
    expect(panel.textContent).toContain('Verbrauch: 2 Dosen / 1');
    expect(screen.queryByRole('button', { name: 'Regel speichern' })).toBeNull();
    fireEvent.click(toggle());
    expect(panel.hidden).toBe(true);
    expect(client.rpc).not.toHaveBeenCalled();
  });
  test('does not display a disclosure for a confirmed absent rule', async () => {
    const { query } = setup(null);
    await act(async () => { await query.maybeSingle.mock.results[0].value; });
    expect(screen.queryByRole('button', { name: 'Automatischer Verbrauch: Testfutter' })).toBeNull();
  });
  test('does not fetch without a ready connection and refreshes when it becomes available', async () => {
    const { client, view } = setup(row, false);
    expect(client.from).not.toHaveBeenCalled();
    view.rerender(<ConnectedConsumptionRule client={client} householdId="home" product={product} available/>);
    await screen.findByRole('button', { name: 'Automatischer Verbrauch: Testfutter' });
    expect(client.from).toHaveBeenCalledTimes(1);
    expect(client.rpc).not.toHaveBeenCalled();
  });
  test('updates or hides the summary after pending inventory synchronization', async () => {
    const { client, query, view } = setup();
    await screen.findByRole('button', { name: 'Automatischer Verbrauch: Testfutter' });
    view.rerender(<ConnectedConsumptionRule client={client} householdId="home" product={product} available={false}/>);
    query.maybeSingle.mockResolvedValue({ data: null, error: null });
    view.rerender(<ConnectedConsumptionRule client={client} householdId="home" product={product} available/>);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Automatischer Verbrauch: Testfutter' })).toBeNull());
  });
});
