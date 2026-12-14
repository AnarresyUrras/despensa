import { describe, expect, test } from 'vitest';
import { spendingOverview } from '../../src/features/spending/spendingOverview.js';

const input = {
  spendMonth: '2026-12', spendTotal: 140, currentDate: '2026-12-14',
  last6: [{ ym: '2026-11', total: 200 }, { ym: '2026-12', total: 140 }],
  purchases: [
    { date: '2025-12-01', price: 99, qty: 1 },
    { date: '2026-01-01', price: 10, qty: 3 },
    { date: '2026-11-02', price: 200, qty: 1 },
    { date: '2026-12-14', price: 70, qty: 2 },
    { date: '2027-01-01', price: 90, qty: 1 }
  ]
};

describe('UX-07 recorded spending metrics', () => {
  test('uses elapsed days in the current month and all records of the selected year', () => {
    expect(spendingOverview(input)).toEqual({ previousTotal: 200, comparison: -30, year: 2026, days: 14, weeklyAverage: 70, yearTotal: 370 });
  });

  test('uses the entire selected historical month including leap days', () => {
    const result = spendingOverview({ ...input, spendMonth: '2024-02', spendTotal: 290, last6: [], purchases: [] });
    expect(result).toMatchObject({ comparison: null, days: 29, weeklyAverage: 70, yearTotal: 0 });
  });

  test('does not claim a percentage change when the previous month has no expenses', () => {
    const result = spendingOverview({ ...input, last6: [{ ym: '2026-11', total: 0 }], spendTotal: 0, purchases: [] });
    expect(result).toMatchObject({ previousTotal: 0, comparison: null, weeklyAverage: 0, yearTotal: 0 });
  });
});
