import { shiftMonth } from '../../utils/dates.js';
import { shopKeys } from '../../utils/shops.js';

export const selectMonthPurchases = (purchases, spendMonth) =>
  purchases
  .filter(x => x.date.slice(0, 7) === spendMonth)
  .sort((a, b) => b.date.localeCompare(a.date))
;

export function summarizeSpending(monthPurchases, purchases, spendMonth) {
  const spendTotal = monthPurchases.reduce((a, x) => a + x.price * x.qty, 0);
  const saveTotal = monthPurchases.reduce((a, x) => a + (x.saving || 0), 0);
  const spendByShop = Object.entries(
    monthPurchases.reduce((acc, x) => {
      acc[x.shop] = (acc[x.shop] || 0) + x.price * x.qty;
      return acc;
    }, {})
  ).sort((a, b) => b[1] - a[1]);
  const last6 = Array.from({ length: 6 }, (_, i) => {
    const ym = shiftMonth(spendMonth, i - 5);
    const byShop = {};
    purchases
      .filter(x => x.date.slice(0, 7) === ym)
      .forEach(x => {
        byShop[x.shop] = (byShop[x.shop] || 0) + x.price * x.qty;
      });
    return {
      ym,
      byShop,
      total: Object.values(byShop).reduce((a, v) => a + v, 0)
    };
  });
  const maxMonth = Math.max(1, ...last6.map(x => x.total));
  const legendShops = shopKeys(Object.assign({}, ...last6.map(m => m.byShop)));

  return {
    spendTotal,
    saveTotal,
    spendByShop,
    last6,
    maxMonth,
    legendShops
  };
}
