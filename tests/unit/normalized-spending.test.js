import { describe, expect, it } from 'vitest';
import { selectMonthPurchases, summarizeSpending } from '../../src/features/spending/spendingSelectors.js';

describe('normalized spending', () => {
  it('counts paid totals once and excludes unknown savings', () => {
    const purchases = [
      { date: '2026-12-01', store: 'REWE City', retailerId: 'r1', totalCents: 1250, couponCents: 100, lines: [{ savingsCents: 200 }, { savingsCents: null }] },
      { date: '2026-12-02', store: 'Rewe', retailerId: 'r1', totalCents: 350, lines: [] },
      { date: '2026-12-03', store: '', retailerId: null, totalCents: 500, lines: [] },
      { date: '2026-11-01', store: 'Rewe', retailerId: 'r1', totalCents: 700, lines: [] }
    ];
    const result = summarizeSpending(selectMonthPurchases(purchases, '2026-12'), purchases, '2026-12', [{ id: 'r1', name: 'Rewe' }]);
    expect(result.spendTotal).toBe(21);
    expect(result.saveTotal).toBe(2);
    expect(result.spendByShop).toEqual([['Rewe', 16], ['Andere', 5]]);
    expect(result.last6.at(-1).total).toBe(21);
    expect(result.last6.at(-2).total).toBe(7);
  });

  it('preserves legacy purchase calculations', () => {
    const purchases = [{ date: '2026-12-01', shop: 'Rewe', price: 2.5, qty: 3, saving: 1 }];
    const result = summarizeSpending(purchases, purchases, '2026-12');
    expect(result.spendTotal).toBe(7.5);
    expect(result.saveTotal).toBe(1);
  });
});
