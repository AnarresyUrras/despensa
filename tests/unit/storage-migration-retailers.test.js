import { describe, expect, it } from 'vitest';
import { planLegacyRetailers } from '../../scripts/storage-migration-retailers.mjs';

describe('historical retailer migration', () => {
  const expenses = [
    { id: 'a', store: 'Rewe', totalCents: 6352, lines: [] },
    { id: 'b', store: ' REWE ', totalCents: 6352, lines: [] },
    { id: 'c', store: 'Lidl', totalCents: 100, lines: [] },
    { id: 'd', store: 'Andere', totalCents: 200, lines: [] },
    { id: 'e', store: '', totalCents: 300, lines: [] },
    { id: 'f', store: null, totalCents: 400, lines: [] }
  ];

  it('groups equivalent names and preserves original aliases and expenses', async () => {
    const result = await planLegacyRetailers(expenses);
    expect(result.retailers).toHaveLength(2);
    const [a, b, c, d, e, f] = result.expenseHeaders;
    expect(a.retailerId).toBe(b.retailerId);
    expect(a.retailerId).not.toBe(c.retailerId);
    expect([d, e, f].map(expense => expense.retailerId)).toEqual([null, null, null]);
    expect(result.retailers.find(retailer => retailer.id === a.retailerId).aliases)
      .toEqual([' REWE ', 'Rewe']);
    expect(result.expenseHeaders.map(({ retailerId: _retailerId, ...expense }) => expense)).toEqual(expenses);
  });

  it('produces stable retailer identities independently of expense order', async () => {
    const forward = await planLegacyRetailers(expenses);
    const reverse = await planLegacyRetailers([...expenses].reverse());
    expect(reverse.retailers).toEqual(forward.retailers);
    expect(reverse.expenseHeaders).toEqual([...forward.expenseHeaders].reverse());
  });

  it('rejects collisions with existing record identities', async () => {
    const { retailers } = await planLegacyRetailers(expenses);
    await expect(planLegacyRetailers(expenses, [retailers[0].id])).rejects.toThrow('collision');
  });

  it('does not create retailers for an empty purchase history', async () => {
    expect(await planLegacyRetailers([])).toEqual({ retailers: [], expenseHeaders: [] });
  });
});
