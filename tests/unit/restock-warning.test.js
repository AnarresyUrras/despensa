import { describe, expect, test } from 'vitest';
import { restockWarning, stockConsumptionForecast } from '../../src/domain/inventory/consumptionRules.js';

const rule = { startDate: '2026-01-01', quantity: 2, interval: 1, intervalUnit: 'day', minimumStock: 12,
  enabled: true, notificationsEnabled: true, stockUnit: 'Dosen', processedOccurrences: 0 };
const warning = (stock, overrides = {}, asOf = '2026-01-01', unit = 'Dosen') => {
  const active = { ...rule, ...overrides };
  return restockWarning(active, stockConsumptionForecast(active, { closed: stock, opened: 0, unit }, asOf));
};

describe('PET-01 restock hints', () => {
  test('warns at and below the threshold, including zero', () => {
    expect(warning(12)).toBe('threshold');
    expect(warning(11)).toBe('threshold');
    expect(warning(0, { minimumStock: 0 })).toBe('threshold');
  });
  test('uses the seven-day boundary without warning eight days early', () => {
    expect(warning(14)).toBe('soon');
    expect(warning(15)).toBeNull();
  });
  test('honors disabled hints, paused rules and incompatible units', () => {
    expect(warning(0, { notificationsEnabled: false })).toBeNull();
    expect(warning(0, { enabled: false })).toBeNull();
    expect(warning(0, {}, '2026-01-01', 'kg')).toBeNull();
  });
  test('does not warn based on an unreconciled snapshot', () => {
    expect(warning(0, {}, '2026-01-02')).toBeNull();
  });
  test('uses actual calendar months, not the daily average', () => {
    const monthly = { startDate: '2024-01-31', intervalUnit: 'month', quantity: 1, minimumStock: 0 };
    expect(warning(1, monthly, '2024-02-21')).toBeNull();
    expect(warning(1, monthly, '2024-02-22')).toBe('soon');
  });
  test('does not warn if a future start or out-of-range occurrence prevents imminent depletion', () => {
    expect(warning(13, { startDate: '2026-02-01' })).toBeNull();
    expect(warning(13, { interval: Number.MAX_SAFE_INTEGER })).toBeNull();
  });
});
