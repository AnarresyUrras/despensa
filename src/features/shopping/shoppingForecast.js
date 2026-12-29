import { optimizeShopping } from '../../domain/shoppingOptimizer.js';
import { isActivePromotion } from '../catalog/activePromotions.js';
import { aggregateBudgetPurchases, productExpenseGroup } from '../spending/budgetAnalytics.js';

const safe = Number.isSafeInteger;
const sum = values => {
  const total = values.reduce((a, b) => a + b, 0);
  return safe(total) ? total : null;
};

export function shoppingForecast({ data, items, pricing, voided, today, promotions = [], preferred = "best" }) {
  // Ignore all checked/finished rows just like the shopping optimizer. Guard
  // overlapping requirements and price/quantity incompatibilities in that
  // single calculation; do not make a second inferred shopping list.
  const result = optimizeShopping({ data, items, pricing, voided, today, promotions: promotions.filter(p => isActivePromotion(p, today)) });
  const count = result.options.length;
  const single = result.single;
  const multi = result.multi;
  const best = [single, multi].filter(Boolean).sort((a,b) =>
    a.missing.length - b.missing.length || a.subtotal - b.subtotal || a.stores.length - b.stores.length)[0] ?? null;
  const basket = (preferred === "single" ? single : preferred === "multi" ? multi : null) ?? best;
  const lines = basket?.lines ?? [];
  const missing = basket?.missing ?? result.options;
  const byStore = new Map();
  for (const line of lines) {
    const retailer = line.observation.retailer;
    const store = byStore.get(retailer.key) ?? { ...retailer, total: 0, lines: [] };
    store.total += line.total;
    store.lines.push(line);
    byStore.set(retailer.key, store);
  }
  return { count, lines, missing, stores: [...byStore.values()], single, multi, basket,
    priced: lines.length, totalCents: basket?.subtotal ?? (count === 0 ? 0 : null),
    complete: count === 0 || Boolean(basket && missing.length === 0),
    uncertain: lines.filter(line => line.bulk === 'uncertain').length,
    tooManyStores: result.tooManyStores };
}

function groupFor(product, classification, categories) {
  return categories.some(category => category.id === product?.categoryId)
    ? productExpenseGroup(product, classification) : 'unclassified';
}

// A forecast is a separate advisory layer over the confirmed cash ledger.
// Only fully classified, priced food rows contribute a defensible balance.
// Non-food missing prices do not affect the food budget but remain incomplete
// in the shopping total. Unknown purchase categories prevent a firm balance.
export function shoppingBudgetImpact({ data, purchases, forecast, settings, today, budgetMonth }) {
  const month = today.slice(0, 7);
  if (budgetMonth !== month) return { status: 'notCurrent' };
  const budgetCents = settings?.monthly?.[month];
  if (!safe(budgetCents) || budgetCents < 0) return { status: 'noBudget' };
  const classification = settings?.classification;
  const report = aggregateBudgetPurchases(data, purchases, month + '-01', today, classification);
  const categories = data.categories ?? [];
  const group = row => groupFor(row.product, classification, categories);
  const knownFoodCents = sum(forecast.lines.filter(line => group(line) === 'food').map(line => line.total));
  const unknown = [...forecast.lines,...forecast.missing].filter(row => group(row) === 'unclassified').length;
  const missingFood = forecast.missing.filter(row => group(row) === 'food').length;
  const remainingCents = report && safe(report.foodTotalCents) && safe(knownFoodCents)
    ? budgetCents - report.foodTotalCents - knownFoodCents : null;
  const uncertainLedger = !report || report.incomplete > 0 || !safe(report.foodTotalCents) ||
    !safe(report.unclassifiedCents) || report.unclassifiedCents !== 0 || report.unallocatedCouponCents !== 0 ||
    (report.detailRows ?? []).some(row => row.group === 'unclassified');
  if (unknown || missingFood || uncertainLedger || !safe(remainingCents)) {
    return { status: 'partial', knownFoodCents, unknown, missingFood };
  }
  return { status: 'complete', knownFoodCents, remainingCents };
}
