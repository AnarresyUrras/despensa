import { describe, expect, it } from 'vitest';
import { convertLegacyExpense } from '../../scripts/storage-migration-expenses.mjs';

const expense = {
  id: 'expense-1', name: 'Einkauf', shop: 'Test store',
  date: '2026-12-01', qty: 1, usual: 0, saving: 0, price: 63.52
};

describe('legacy expense conversion', () => {
  it('preserves historical expense without inventing purchase lines', () => {
    expect(convertLegacyExpense(expense, 'EUR')).toEqual({
      id: expense.id, date: expense.date, store: expense.shop,
      description: expense.name, currency: 'EUR', totalCents: 6352, lines: []
    });
  });
  it('preserves distinct identities for equal amounts', () => {
    expect(convertLegacyExpense({ ...expense, id: 'expense-2' }, 'EUR').id)
      .not.toBe(convertLegacyExpense(expense, 'EUR').id);
  });
  it('converts decimal money without floating point rounding', () => {
    expect(convertLegacyExpense({ ...expense, price: 0.29 }, 'EUR').totalCents).toBe(29);
  });
  it('rejects ambiguous records and unsupported precision', () => {
    for (const change of [{ qty: 2 }, { saving: 1 }, { price: 1.001 }, { price: -1 }]) {
      expect(() => convertLegacyExpense({ ...expense, ...change }, 'EUR')).toThrow();
    }
    expect(() => convertLegacyExpense(expense)).toThrow();
  });
});
