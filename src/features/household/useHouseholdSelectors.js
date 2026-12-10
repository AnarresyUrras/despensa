import { useMemo } from 'react';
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
  selectCategoryNames,
  selectEffectiveCategory,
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
  stockCat
}) {
  const q = search.toLowerCase();

  const stockFiltered = useMemo(
    () => selectByName(data.stock, q),
    [data.stock, q]
  );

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
  const days = selectPlanDays(todayStr);

  const planByDate = useMemo(
    () => selectPlanByDate(data.plan),
    [data.plan]
  );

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

  const catNames = selectCategoryNames(data.categories);
  const effCat = selectEffectiveCategory(stockCat, catNames);
  const needs = computeNeeds(data);
  const cookBySlot = selectCookBySlot(data.cooks);

  const stockGroups = selectStockGroups(
    data.categories, stockFiltered, catNames, search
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
    catNames,
    effCat,
    needs,
    cookBySlot,
    stockGroups
  };
}
