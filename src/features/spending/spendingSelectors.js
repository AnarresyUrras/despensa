import { shiftMonth } from '../../utils/dates.js';
import { shopKeys } from '../../utils/shops.js';

export const selectMonthPurchases = (purchases, spendMonth) =>
  purchases
  .filter(x => x.date.slice(0, 7) === spendMonth)
  .sort((a, b) => b.date.localeCompare(a.date))
;

export function summarizeSpending(monthPurchases, purchases, spendMonth, retailers = []) {
  const retailerNames = new Map(retailers.map(retailer => [retailer.id, retailer.name]));
  const project = purchase => {
    if (!Number.isSafeInteger(purchase.totalCents)) return purchase;
    return {
      ...purchase,
      shop: retailerNames.get(purchase.retailerId) ?? (purchase.store || 'Andere'),
      price: purchase.totalCents / 100,
      qty: 1,
      saving: (purchase.lines ?? []).reduce((sum, line) => sum + (line.savingsCents ?? 0), 0) / 100
    };
  };
  monthPurchases = monthPurchases.map(project);
  purchases = purchases.map(project);
  const spendTotal = monthPurchases.reduce((a, x) => a + x.price * x.qty, 0);
  const saveTotal = monthPurchases.reduce((a, x) => a + (x.saving || 0), 0);
  const spendByShop = Object.entries(
    monthPurchases.reduce((acc, x) => {
      acc[x.shop] = (acc[x.shop] || 0) + x.price * x.qty;
      return acc;
    }, Object.create(null))
  ).sort((a, b) => b[1] - a[1]);
  const last6 = Array.from({ length: 6 }, (_, i) => {
    const ym = shiftMonth(spendMonth, i - 5);
    const byShop = Object.create(null);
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


// Read only the committed V2 snapshot, never the projected outbox view.
export function confirmedSpendingSnapshot(confirmedData, activeHouseholdId, voidedExpenses, confirmed, month) {
  if (!confirmed || confirmedData?.storageVersion !== 2 || !activeHouseholdId ||
      confirmedData.householdId !== activeHouseholdId || !(voidedExpenses instanceof Set)) return null;
  const purchases = confirmedData.purchases.filter(purchase => !voidedExpenses.has(purchase.id));
  const monthPurchases = selectMonthPurchases(confirmedData.purchases, month);
  return { data: confirmedData, purchases, monthPurchases,
    ...summarizeSpending(monthPurchases.filter(purchase => !voidedExpenses.has(purchase.id)), purchases, month, confirmedData.retailers) };
}
