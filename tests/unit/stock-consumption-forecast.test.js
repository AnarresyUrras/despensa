import { describe, expect, test } from 'vitest';
import { consumptionCalendarDate, stockConsumptionForecast } from '../../src/domain/inventory/consumptionRules.js';

const rule = { startDate: '2026-01-01', quantity: 2, interval: 1, intervalUnit: 'day', minimumStock: 12,
  enabled: true, stockUnit: 'Dosen', processedOccurrences: 0 };
const product = { closed: 46, opened: 2, unit: 'Dosen' };
const forecast = (overrides = {}, stock = product, date = '2026-01-01') =>
  stockConsumptionForecast({ ...rule, ...overrides }, stock, date);

describe('PET-01 stock forecast', () => {
  test('uses the entire stock and the scheduled event dates', () => {
    expect(forecast()).toEqual({ status: 'ready', stock: 48, dailyConsumption: 2, remainingDays: 24,
      restockDate: '2026-01-19', depletionDate: '2026-01-25' });
  });
  test('shows today at the threshold and when empty', () => {
    expect(forecast({}, { ...product, closed: 10 })).toMatchObject({ restockDate: '2026-01-01', remainingDays: 6 });
    expect(forecast({}, { ...product, closed: 0, opened: 0 })).toMatchObject({ restockDate: '2026-01-01', depletionDate: '2026-01-01', remainingDays: 0 });
  });
  test('supports fractional stock quantities and a final partial deduction', () => {
    expect(forecast({ minimumStock: 0 }, { ...product, closed: 2.5, opened: 0 })).toMatchObject({ stock: 2.5, remainingDays: 2, depletionDate: '2026-01-03' });
  });
  test('uses the cursor instead of deducting the same consumption again', () => {
    expect(forecast({ processedOccurrences: 18 }, { ...product, closed: 12, opened: 0 }, '2026-01-19')).toMatchObject({ stock: 12, remainingDays: 6, restockDate: '2026-01-19', depletionDate: '2026-01-25' });
  });
  test('does not present dates for overdue or future cursors', () => {
    expect(forecast({}, product, '2026-01-02')).toEqual({ status: 'pending', stock: 48, dailyConsumption: 2 });
    expect(forecast({ processedOccurrences: 1 })).toEqual({ status: 'pending', stock: 48, dailyConsumption: 2 });
  });
  test('handles future starts and whole weekly intervals across DST', () => {
    expect(forecast({ startDate: '2026-03-23', intervalUnit: 'week', quantity: 1, minimumStock: 1 },
      { ...product, closed: 2, opened: 0 }, '2026-03-20')).toEqual({ status: 'ready', stock: 2,
      dailyConsumption: 1 / 7, remainingDays: 17, restockDate: '2026-03-30', depletionDate: '2026-04-06' });
  });
  test('clamps short months without drifting from the start day', () => {
    expect(forecast({ startDate: '2024-01-31', intervalUnit: 'month', quantity: 1, minimumStock: 1 },
      { ...product, closed: 2, opened: 0 }, '2024-01-31')).toMatchObject({ remainingDays: 60, restockDate: '2024-02-29', depletionDate: '2024-03-31' });
  });
  test('keeps paused and incompatible rules from projecting future stock', () => {
    expect(forecast({ enabled: false })).toEqual({ status: 'paused' });
    expect(forecast({}, { ...product, unit: 'kg' })).toEqual({ status: 'unitMismatch' });
  });
  test('does not invent dates beyond the supported calendar', () => {
    expect(forecast({ interval: Number.MAX_SAFE_INTEGER })).toMatchObject({ status: 'ready', remainingDays: null, depletionDate: null, restockDate: null });
  });
  test('rejects invalid quantities without breaking the inventory view', () => {
    expect(forecast({}, { ...product, opened: -1 })).toEqual({ status: 'invalid' });
    expect(forecast({}, { ...product, closed: undefined })).toEqual({ status: 'invalid' });
  });
  test('uses Berlin calendar days, including the summer offset', () => {
    expect(consumptionCalendarDate(new Date('2026-01-01T23:30:00Z'))).toBe('2026-01-02');
    expect(consumptionCalendarDate(new Date('2026-07-01T22:30:00Z'))).toBe('2026-07-02');
  });
});
