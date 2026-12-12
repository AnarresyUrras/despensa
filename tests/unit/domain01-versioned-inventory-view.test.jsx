import { test, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { VersionedInventoryView } from '../../src/features/household/VersionedInventoryView.jsx';
const row = (kind, data) => ({ kind, id: data.id, data });
const snapshot = { domainVersion: 2, rows: [
  row('recipe', { id: 'r', name: 'Fictional stew', ingredients: [] }),
  row('cooked_batch', { id: 'b1', recipeId: 'r', medium: 2, small: 1, preparedOn: '2026-12-01' }),
  row('cooked_batch', { id: 'b2', recipeId: 'r', medium: 3, small: 2, preparedOn: '2026-12-11' })
] };
test('shows the two real batches without offering legacy inventory controls', () => {
  const reload = vi.fn();
  const { rerender } = render(<VersionedInventoryView snapshot={snapshot} day="2026-12-11" now={0} onReload={reload} loading={false}/>);
  expect(screen.getByText('Fictional stew')).toBeTruthy();
  expect(screen.getByText(/Zubereitet: 2026-12-01/)).toBeTruthy();
  expect(screen.getByText(/Zubereitet: 2026-12-11/)).toBeTruthy();
  expect(screen.getAllByRole('button')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Bestand neu laden' }));
  expect(reload).toHaveBeenCalledTimes(1);
  rerender(<VersionedInventoryView snapshot={null} day="2026-12-11" now={0} onReload={reload} loading={true}/>);
  expect(screen.queryByText('Fictional stew')).toBeNull();
  expect(screen.getByRole('status')).toBeTruthy();
});

test('enabled controls send a manual batch command and preserve cancellation', () => {
  const send = vi.fn();
  const prompt = vi.spyOn(globalThis, 'prompt').mockReturnValueOnce('1').mockReturnValueOnce(null);
  try {
    const { rerender } = render(<VersionedInventoryView snapshot={snapshot} day="2026-12-11" now={0} onReload={() => {}} loading={false} onCommand={send} editable/>);
    const buttons = screen.getAllByRole('button', { name: 'M entnehmen' });
    fireEvent.click(buttons[1]);
    expect(send).toHaveBeenCalledWith({ type: 'freezer', payload: { action: 'consume', recipeId: 'r', batchId: 'b1', size: 'M', quantity: 1 } });
    fireEvent.click(buttons[2]);
    expect(send).toHaveBeenCalledTimes(1);
    rerender(<VersionedInventoryView snapshot={snapshot} day="2026-12-11" now={0} onReload={() => {}} loading={false} onCommand={send} editable={false}/>);
    expect(screen.getAllByRole('button', { name: 'M entnehmen' }).every(button => button.disabled)).toBe(true);
  } finally { prompt.mockRestore(); }
});

test('navigation restores catalog and movement history without legacy write controls', () => {
  const data = { domainVersion: 2, rows: [
    ...snapshot.rows,
    row('catalog', { id: 'offer', name: 'Fictional beans', usualPrice: 3, bestPrice: 2, targetPrice: 2, priceHistory: [{ shop: 'Rewe', price: 2, date: '2026-12-01' }] }),
    row('log', { id: 'transfer', scope: 'stock', type: 'move', name: 'Fictional rice', qty: 2, unit: 'Packungen' }),
    row('log', { id: 'consume', scope: 'freezer', type: 'out', name: 'Fictional stew', qty: 1 })
  ] };
  const props = { snapshot: data, day: '2026-12-12', now: 0, onReload: vi.fn(), loading: false };
  const { rerender } = render(<VersionedInventoryView {...props} tab="offers"/>);
  expect(screen.getByText('Fictional beans')).toBeTruthy();
  expect(screen.getByText('Preisverlauf (1)')).toBeTruthy();
  expect(screen.queryByText('Fictional stew')).toBeNull();
  expect(screen.getAllByRole('button')).toHaveLength(1);
  rerender(<VersionedInventoryView {...props} tab="stock"/>);
  expect(screen.getByText(/Verschoben/)).toBeTruthy();
  expect(screen.queryByText('Fictional stew')).toBeNull();
  rerender(<VersionedInventoryView {...props} tab="freezer"/>);
  expect(screen.getByText(/Entnahme/)).toBeTruthy();
  expect(screen.queryByText(/Verschoben/)).toBeNull();
});

test('spending view uses receipt totals and keeps undated history visible', () => {
  const data = { domainVersion: 2, rows: [
    row('purchase', { id: 'purchase', name: 'Fictional beans', date: '2026-12-01', shop: 'Rewe', price: 1.66, qty: 3, totalCents: 499 }),
    row('purchase', { id: 'unknown-date', name: 'Historical purchase', shop: 'Lidl', price: 1, qty: 2 })
  ] };
  render(<VersionedInventoryView snapshot={data} day="2026-12-12" now={0} onReload={vi.fn()} loading={false}
    tab="spending" spendMonth="2026-12" setSpendMonth={vi.fn()}/>);
  expect(screen.getByText('Historical purchase', { exact: false })).toBeTruthy();
  expect(screen.getAllByText(/4,99/).length).toBeGreaterThan(0);
  expect(screen.queryByRole('button', { name: 'Einkauf speichern' })).toBeNull();
  expect(screen.queryByTitle('Löschen')).toBeNull();
});
