import { useMemo } from 'react';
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
  scanLocationId
}) {
  const q = search.toLowerCase();

  const mealsView = useMemo(
    () => selectMeals(data.freezerMeals, q, mealSort, mealCat, mealStatus),
    [data.freezerMeals, q, mealSort, mealCat, mealStatus]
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
    () => selectCatalog(data.catalog, q),
    [data.catalog, q]
  );

  const expiring = useMemo(
    () => selectExpiring(data.stock),
    [data.stock]
  );

  const totals = selectHouseholdTotals(data);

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

  const spending = summarizeSpending(
    monthPurchases, data.purchases, spendMonth
  );

  const locations = data.categories; // legacy physical storage records
  const effectiveScanLocationId = effectiveLocationId(scanLocationId, locations);
  const needs = computeNeeds(data);
  const cookBySlot = selectCookBySlot(data.cooks);

  const stockGroups = selectStockGroups(
    locations, data.stock, ''
  );

  return {
    mealsView,
    freezerLogAll,
    stockLogAll,
    freezerLog,
    stockLog,
    catalogView,
    expiring,
    ...totals,
    days,
    planByDate,
    plannedByMeal,
    monthPurchases,
    ...spending,
    locations,
    effectiveScanLocationId,
    needs,
    cookBySlot,
    stockGroups
  };
}
