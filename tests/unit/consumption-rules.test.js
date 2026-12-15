import { describe, expect, it } from 'vitest';
import { calculateConsumption, countDueOccurrences, forecastConsumption, validateConsumptionRule } from '../../src/domain/inventory/consumptionRules.js';

const rule = { startDate: '2026-01-01', quantity: 2, interval: 1, intervalUnit: 'day', minimumStock: 12, enabled: true };
const calculate = (asOfDate, stock = 48, processedOccurrences = 0, overrides = {}) =>
  calculateConsumption({ ...rule, ...overrides }, { asOfDate, stock, processedOccurrences });

describe('automatic inventory consumption', () => {
  it('does not consume before the first full interval', () => {
    expect(calculate('2025-12-31').consumed).toBe(0);
    expect(calculate('2026-01-01').consumed).toBe(0);
    expect(calculate('2026-01-02').consumed).toBe(2);
  });
  it('catches up and reaches the restock threshold', () => {
    expect(calculate('2026-01-19')).toEqual({ consumed: 36, remainingStock: 12, processedOccurrences: 18, needsRestock: true });
  });
  it('does not consume the same occurrence twice', () => {
    expect(calculate('2026-01-19', 12, 18).consumed).toBe(0);
  });
  it('does not create negative stock or consumption debt', () => {
    const empty = calculate('2026-01-10', 3);
    expect(empty.remainingStock).toBe(0);
    expect(empty.processedOccurrences).toBe(9);
    expect(calculate('2026-01-10', 48, empty.processedOccurrences).consumed).toBe(0);
  });
  it('advances the cursor without consuming while paused', () => {
    const paused = calculate('2026-01-10', 48, 0, { enabled: false });
    expect(paused.consumed).toBe(0);
    expect(calculate('2026-01-11', 48, paused.processedOccurrences).consumed).toBe(2);
  });
  it('does not rewind the cursor after a clock rollback', () => {
    expect(calculate('2026-01-02', 48, 9).processedOccurrences).toBe(9);
  });
  it('uses full calendar weeks across daylight saving changes', () => {
    const weekly = { ...rule, startDate: '2026-03-23', intervalUnit: 'week' };
    expect(countDueOccurrences(weekly, '2026-03-29')).toBe(0);
    expect(countDueOccurrences(weekly, '2026-03-30')).toBe(1);
  });
  it('clamps monthly occurrences without drifting from the original anchor', () => {
    const monthly = { ...rule, startDate: '2024-01-31', intervalUnit: 'month' };
    expect(countDueOccurrences(monthly, '2024-02-28')).toBe(0);
    expect(countDueOccurrences(monthly, '2024-02-29')).toBe(1);
    expect(countDueOccurrences(monthly, '2024-03-30')).toBe(1);
    expect(countDueOccurrences(monthly, '2024-03-31')).toBe(2);
  });
  it('forecasts threshold and depletion using the next scheduled occurrence', () => {
    expect(forecastConsumption(rule, { stock: 48, asOfDate: '2026-01-01' })).toEqual({ nextConsumptionDate: '2026-01-02', restockDate: '2026-01-19', depletionDate: '2026-01-25' });
  });
  it('reports an immediate threshold and no future deductions for paused rules', () => {
    expect(forecastConsumption({ ...rule, enabled: false }, { stock: 12, asOfDate: '2026-01-01' })).toEqual({ nextConsumptionDate: null, restockDate: '2026-01-01', depletionDate: null });
  });
  it.each([{ quantity: 0 }, { interval: -1 }, { minimumStock: -1 }, { intervalUnit: 'year' }, { startDate: '2026-02-30' }, { enabled: 'true' }])('rejects invalid rule %j', override => {
    expect(() => validateConsumptionRule({ ...rule, ...override })).toThrow();
  });
  it('rejects invalid stock and processing cursor', () => {
    expect(() => calculate('2026-01-01', -1)).toThrow();
    expect(() => calculate('2026-01-01', 48, 0.5)).toThrow();
  });
});
