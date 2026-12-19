import { describe, expect, test } from 'vitest';
import { fromNormalizedRows, toNormalizedRows, applyNormalizedChanges } from '../../src/domain/normalizedHousehold.js';

const householdId = 'household-test';
const retailerId = 'retailer-00000000-0000-4000-8000-000000000001';
const row = (kind, data) => ({ household_id: householdId, id: data.id, kind, data });
const retailer = row('retailer', { id: retailerId, name: 'Rewe', aliases: ['Rewe', ' REWE '] });
const expense = {
  id: 'expense-1', date: '2026-12-01', store: ' REWE ', description: 'Groceries',
  currency: 'EUR', totalCents: 6352, lines: [], retailerId
};
const snapshot = (data = expense) => fromNormalizedRows([retailer, row('purchase', data)], householdId);

describe('normalized expense headers', () => {
  test('round trips the original store spelling and exact cents', () => {
    expect(toNormalizedRows(snapshot(), householdId)).toEqual(expect.arrayContaining([retailer, row('purchase', expense)]));
  });

  test.each([
    { totalCents: -1 }, { totalCents: 1.5 }, { totalCents: Number.MAX_SAFE_INTEGER + 1 },
    { currency: 'USD' }, { date: '' }, { description: null },
    { retailerId: 'missing' }, { retailerId: null }, { store: 'Lidl' },
    { lines: null }, { unexpected: true }
  ])('rejects invalid expense headers: %j', fields => {
    expect(() => snapshot({ ...expense, ...fields })).toThrow();
  });

  test.each(['Andere', ' andere ', ''])('allows generic store %j without a retailer', store => {
    expect(snapshot({ ...expense, store, retailerId: null }).purchases[0].retailerId).toBeNull();
    expect(() => snapshot({ ...expense, store })).toThrow();
  });

  test('rejects deleting a referenced retailer without changing the source snapshot', () => {
    const data = snapshot();
    expect(() => applyNormalizedChanges(data, householdId, { deletedIds: [retailerId] })).toThrow();
    expect(data.retailers).toHaveLength(1);
    expect(data.purchases[0]).toEqual(expense);
  });
});
