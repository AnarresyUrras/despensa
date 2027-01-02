import { useMemo } from 'react';
import { selectResolvedStock, selectNormalizedLocationOptions, selectNormalizedStockGroups } from '../../domain/normalizedHousehold.js';
import { effectiveLocationId } from '../../domain/legacyLocationSelection.js';
import { groupLog } from '../activity/movementRules.js';
import { computeNeeds } from '../shopping/shoppingRequirements.js';
import {
  selectMonthPurchases,
  summarizeSpending
} from '../spending/spendingSelectors.js';

import {
  selectByName,
  selectMeals,
  selectCatalog,
  selectExpiring,
  selectHouseholdTotals,
  selectPlanDays,
  selectPlanByDate,
  selectPlannedByMeal,
  selectCookBySlot,
  selectStockGroups
} from '../../domain/householdSelectors.js';

export function useHouseholdSelectors({
  data,
  search,
  mealSort,
  mealCat,
  mealStatus,
  todayStr,
  spendMonth,
  scanLocationId, expenseVoids, locale
}) {
  const q = search.toLowerCase();
  const normalized = data.storageVersion === 2;
  const stock = useMemo(() => normalized ? selectResolvedStock(data) : data.stock, [data, normalized]);
  const locations = useMemo(() => normalized ? selectNormalizedLocationOptions(data) : data.categories, [data, normalized]);
  const catalog = normalized ? data.products : data.catalog;
  const calculationData = useMemo(() => normalized
    ? { ...data, stock, categories: locations, catalog }
    : data, [data, normalized, stock, locations, catalog]);

  const mealsView = useMemo(
    () => selectMeals(data.freezerMeals, q, mealSort, mealCat, mealStatus, locale),
    [data.freezerMeals, q, mealSort, mealCat, mealStatus, locale]
  );

  const freezerLogAll = useMemo(
    () => groupLog(data.freezerLog.filter(x => x.scope === 'freezer')),
    [data.freezerLog]
  );

  const stockLogAll = useMemo(
    () => groupLog(data.freezerLog.filter(x => x.scope === 'stock')),
    [data.freezerLog]
  );

  const freezerLog = useMemo(
    () => selectByName(freezerLogAll, q),
    [freezerLogAll, q]
  );

  const stockLog = useMemo(
    () => selectByName(stockLogAll, q),
    [stockLogAll, q]
  );

  const catalogView = useMemo(
    () => selectCatalog(catalog, q, locale),
    [catalog, q, locale]
  );

  const expiring = useMemo(
    () => selectExpiring(stock),
    [stock]
  );

  const totals = selectHouseholdTotals(calculationData);

  const planByDate = useMemo(
    () => selectPlanByDate(data.plan),
    [data.plan]
  );

  const days = selectPlanDays(todayStr, planByDate);

  const plannedByMeal = useMemo(
    () => selectPlannedByMeal(data.plan),
    [data.plan]
  );

  const monthPurchases = useMemo(
    () => selectMonthPurchases(data.purchases, spendMonth),
    [data.purchases, spendMonth]
  );

  const effectivePurchases = expenseVoids ? data.purchases.filter(purchase => !expenseVoids.has(purchase.id)) : data.purchases;
  const spending = summarizeSpending(
    expenseVoids ? monthPurchases.filter(purchase => !expenseVoids.has(purchase.id)) : monthPurchases,
    effectivePurchases, spendMonth, data.retailers
  );

  const effectiveScanLocationId = effectiveLocationId(scanLocationId, locations);
  const needs = computeNeeds(calculationData);
  const cookBySlot = selectCookBySlot(data.cooks);

  const stockGroups = normalized
    ? selectNormalizedStockGroups(data).map(({ location, items }) => ({ cat: location, items }))
    : selectStockGroups(locations, stock, '');

  return {
    mealsView,
    freezerLogAll,
    stockLogAll,
    freezerLog,
    stockLog,
    catalogView,
    resolvedStock: stock,
    expiring,
    ...totals,
    days,
    planByDate,
    plannedByMeal,
    monthPurchases, effectivePurchases,
    ...spending,
    locations,
    effectiveScanLocationId,
    needs,
    cookBySlot,
    stockGroups
  };
}
