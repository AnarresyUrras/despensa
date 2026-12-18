import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { CONSUMPTION_REFRESH_MS, useHouseholdConsumptionRules } from '../../src/features/inventory/useHouseholdConsumptionRules.js';
import { ConnectedConsumptionRule } from '../../src/features/inventory/ConnectedConsumptionRule.jsx';
import { ProductEditForm } from '../../src/features/inventory/ProductEditForm.jsx';
import { stockFields } from '../../src/features/inventory/formFields.js';

const product = { id: 'food', name: 'Testfutter', location: 'Haustiere', unit: 'Dosen', closed: 48, opened: 0 };
const rule = { revision: 'r1', stockUnit: 'Dosen', processedOccurrences: 0, startDate: '2026-01-01',
  quantity: 2, interval: 1, intervalUnit: 'day', minimumStock: 12, enabled: true, notificationsEnabled: true };
const row = { household_id: 'home', stock_id: 'food', revision: 'r1', stock_unit: 'Dosen', processed_occurrences: 0,
  start_date: '2026-01-01', quantity: 2, interval_count: 1, interval_unit: 'day', minimum_stock: 12, enabled: true, notifications_enabled: true };
function makeClient() {
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), gt: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(), order: vi.fn() };
  const client = { from: vi.fn().mockReturnValue(query) };
  return { client, query, props: { client, householdId: 'home', available: true, enabled: true } };
}
function snapshot(value) {
  return { rules: new Map(value ? [['food', value]] : []), confirmed: true, error: false, retry: vi.fn() };
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('PET-01 household consumption synchronization', () => {
  test('refreshes changed and deleted rules using one periodic read loop', async () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const { props, query, client } = makeClient();
    query.order.mockResolvedValueOnce({ data: [row] }).mockResolvedValueOnce({ data: [] });
    const { result, unmount } = renderHook(() => useHouseholdConsumptionRules(props));
    await act(async () => {});
    expect(result.current.rules.get('food').quantity).toBe(2);
    query.order.mockResolvedValueOnce({ data: [{ ...row, quantity: 3, revision: 'r2' }] }).mockResolvedValueOnce({ data: [] });
    await act(async () => { await vi.advanceTimersByTimeAsync(CONSUMPTION_REFRESH_MS); });
    expect(result.current.rules.get('food').quantity).toBe(3);
    query.order.mockResolvedValueOnce({ data: [] });
    await act(async () => { await vi.advanceTimersByTimeAsync(CONSUMPTION_REFRESH_MS); });
    expect(result.current.rules.size).toBe(0);
    unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(CONSUMPTION_REFRESH_MS); });
    expect(client.from).toHaveBeenCalledTimes(5);
  });
  test('refreshes on focus and keeps the last snapshot explicitly unconfirmed after failure', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const { props, query } = makeClient();
    query.order.mockResolvedValueOnce({ data: [row] }).mockResolvedValueOnce({ data: [] });
    const { result } = renderHook(() => useHouseholdConsumptionRules(props));
    await waitFor(() => expect(result.current.confirmed).toBe(true));
    query.order.mockResolvedValueOnce({ error: new Error('network') });
    fireEvent.focus(window);
    await waitFor(() => expect(result.current.error).toBe(true));
    expect(result.current.rules.get('food').revision).toBe('r1');
    expect(result.current.confirmed).toBe(false);
    query.order.mockResolvedValueOnce({ data: [] });
    await act(async () => result.current.retry());
    await waitFor(() => expect(result.current.confirmed).toBe(true));
    expect(result.current.rules.size).toBe(0);
  });
  test('refreshes after reconnecting and after confirmed stock changes', async () => {
    let online = true;
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
    const { props, query, client } = makeClient();
    query.order.mockResolvedValueOnce({ data: [row] }).mockResolvedValueOnce({ data: [] });
    const { result, rerender } = renderHook(p => useHouseholdConsumptionRules(p), { initialProps: props });
    await waitFor(() => expect(result.current.confirmed).toBe(true));
    online = false;
    fireEvent(window, new Event('offline'));
    expect(result.current.confirmed).toBe(false);
    expect(client.from).toHaveBeenCalledTimes(2);
    query.order.mockResolvedValueOnce({ data: [{ ...row, quantity: 3 }] }).mockResolvedValueOnce({ data: [] });
    online = true;
    fireEvent(window, new Event('online'));
    await waitFor(() => expect(result.current.rules.get('food').quantity).toBe(3));
    query.order.mockResolvedValueOnce({ data: [] });
    rerender({ ...props, inventoryVersion: 1 });
    await waitFor(() => expect(result.current.rules.size).toBe(0));
    expect(result.current.confirmed).toBe(true);
  });
  test('does not accept an outstanding read from the previous household', async () => {
    const { props, query } = makeClient();
    let complete;
    query.order.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; })).mockResolvedValueOnce({ data: [] });
    const { result, rerender } = renderHook(p => useHouseholdConsumptionRules(p), { initialProps: props });
    rerender({ ...props, householdId: 'other' });
    await waitFor(() => expect(result.current.confirmed).toBe(true));
    await act(async () => complete({ data: [row] }));
    expect(result.current.rules.size).toBe(0);
  });
  test('does not fold an open summary on a remote edit and removes it on deletion', () => {
    const { rerender } = render(<ConnectedConsumptionRule product={product} available snapshot={snapshot(rule)}/>);
    const toggle = screen.getByRole('button', { name: 'Automatischer Verbrauch: Testfutter' });
    fireEvent.click(toggle);
    rerender(<ConnectedConsumptionRule product={product} available snapshot={snapshot({ ...rule, quantity: 3, revision: 'r2' })}/>);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Verbrauch: 3 Dosen / 1 Tag(e)')).toBeTruthy();
    rerender(<ConnectedConsumptionRule product={product} available snapshot={snapshot(null)}/>);
    expect(screen.queryByRole('button', { name: 'Automatischer Verbrauch: Testfutter' })).toBeNull();
  });
  test('retains the locally edited draft and blocks overwriting a remote rule revision', () => {
    const onSave = vi.fn();
    const fields = stockFields([{ id: 'pets', name: 'Haustiere' }]);
    const connection = { available: true, snapshot: snapshot(rule) };
    const { rerender } = render(<ProductEditForm product={product} fields={fields} connection={connection} onSave={onSave}/>);
    fireEvent.change(screen.getByLabelText('Verbrauchsmenge (Dosen)'), { target: { value: '4' } });
    rerender(<ProductEditForm product={product} fields={fields} connection={{ ...connection, snapshot: snapshot({ ...rule, revision: 'r2', quantity: 3 }) }} onSave={onSave}/>);
    expect(screen.getByLabelText('Verbrauchsmenge (Dosen)').value).toBe('4');
    expect(screen.getByText(/auf einem anderen Gerät geändert/)).toBeTruthy();
    fireEvent.submit(screen.getByRole('button', { name: 'Speichern', exact: true }).closest('form'));
    expect(onSave).not.toHaveBeenCalled();
  });
});
