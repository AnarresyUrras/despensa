import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ConsumptionRuleSummary } from '../../src/features/inventory/ConsumptionRuleEditor.jsx';

const product = { id: 'food', name: 'Fictional food', closed: 46, opened: 2, unit: 'Dosen' };
const rule = { startDate: '2026-01-01', quantity: 2, interval: 1, intervalUnit: 'day', minimumStock: 12,
  stockUnit: 'Dosen', processedOccurrences: 0, enabled: true, notificationsEnabled: true };
const toggle = () => screen.getByRole('button', { name: 'Automatischer Verbrauch: Fictional food' });
function openSummary() {
  fireEvent.click(toggle());
}

describe('PET-01 forecast disclosure', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T12:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  test('refreshes an open forecast after the Berlin calendar day changes', () => {
    const { rerender } = render(<ConsumptionRuleSummary product={product} rule={rule}/>);
    openSummary();
    expect(screen.getByText('24 Tage')).toBeTruthy();
    // Berlin midnight passes while the disclosure remains open.
    vi.setSystemTime(new Date('2026-01-01T23:30:00Z'));
    rerender(<ConsumptionRuleSummary product={{ ...product, opened: 0 }} rule={{ ...rule, processedOccurrences: 1 }}/>);
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('23 Tage')).toBeTruthy();
    expect(screen.getByText('25.1.2026')).toBeTruthy();
    expect(screen.queryByText(/Verbrauch noch nicht abgeglichen/)).toBeNull();
  });
  test('displays the forecast only when opened and updates after stock changes', () => {
    const { rerender } = render(<ConsumptionRuleSummary product={product} rule={rule}/>);
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Reicht noch')).toBeNull();
    openSummary();
    const forecast = within(screen.getByLabelText('Bestandsprognose'));
    expect(forecast.getByText('48 Dosen')).toBeTruthy();
    expect(forecast.getByText('2 Dosen')).toBeTruthy();
    expect(forecast.getByText('Reicht noch')).toBeTruthy();
    expect(forecast.getByText('Nachkauf empfohlen')).toBeTruthy();
    expect(forecast.getByText('Voraussichtlich leer')).toBeTruthy();
    expect(forecast.getByText('24 Tage')).toBeTruthy();
    expect(forecast.getByText('19.1.2026')).toBeTruthy();
    expect(forecast.getByText('25.1.2026')).toBeTruthy();
    rerender(<ConsumptionRuleSummary product={{ ...product, closed: 22 }} rule={rule}/>);
    expect(forecast.getByText('12 Tage')).toBeTruthy();
    fireEvent.click(toggle());
    expect(screen.queryByText('Reicht noch')).toBeNull();
  });
  test('shows a restock hint only for a reconciled enabled rule inside the disclosure', () => {
    const { rerender } = render(<ConsumptionRuleSummary product={{ ...product, closed: 12, opened: 0 }} rule={rule}/>);
    expect(screen.queryByText('Nachkaufgrenze erreicht.')).toBeNull();
    openSummary();
    expect(screen.getByText('Nachkaufgrenze erreicht.')).toBeTruthy();
    rerender(<ConsumptionRuleSummary product={{ ...product, closed: 14, opened: 0 }} rule={rule}/>);
    expect(screen.getByText('Vorrat reicht höchstens 7 Tage.')).toBeTruthy();
    rerender(<ConsumptionRuleSummary product={{ ...product, closed: 14, opened: 0 }} rule={{ ...rule, notificationsEnabled: false }}/>);
    expect(screen.queryByText('Vorrat reicht höchstens 7 Tage.')).toBeNull();
  });
  test('offers an explicit shopping action only during a restock warning', () => {
    const onAddRestock = vi.fn();
    const lowStock = { ...product, closed: 12, opened: 0 };
    const { rerender } = render(<ConsumptionRuleSummary product={lowStock} rule={rule} onAddRestock={onAddRestock}/>);
    expect(screen.queryByRole('button', { name: 'Auf die Einkaufsliste' })).toBeNull();
    openSummary();
    fireEvent.click(screen.getByRole('button', { name: 'Auf die Einkaufsliste' }));
    expect(onAddRestock).toHaveBeenCalledExactlyOnceWith(lowStock, rule);
    rerender(<ConsumptionRuleSummary product={lowStock} rule={rule} onAddRestock={onAddRestock} restockListed/>);
    expect(screen.getByText('Auf der Einkaufsliste')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Auf die Einkaufsliste' })).toBeNull();
    rerender(<ConsumptionRuleSummary product={product} rule={rule} onAddRestock={onAddRestock}/>);
    expect(screen.queryByRole('button', { name: 'Auf die Einkaufsliste' })).toBeNull();
  });
  test('withholds dates when the processing cursor is not reconciled', () => {
    render(<ConsumptionRuleSummary product={product} rule={{ ...rule, startDate: '2025-12-30' }}/>);
    openSummary();
    expect(screen.getByText(/Verbrauch noch nicht abgeglichen/)).toBeTruthy();
    expect(screen.queryByText('Voraussichtlich leer')).toBeNull();
  });
  test('withholds forecasts for paused rules or unavailable connections', () => {
    const { rerender } = render(<ConsumptionRuleSummary product={product} rule={{ ...rule, enabled: false }}/>);
    openSummary();
    expect(screen.queryByText('Reicht noch')).toBeNull();
    rerender(<ConsumptionRuleSummary product={product} rule={rule} available={false}/>);
    expect(screen.getByText(/Prognose nach der nächsten Synchronisierung/)).toBeTruthy();
    expect(screen.queryByText('Reicht noch')).toBeNull();
  });
});
