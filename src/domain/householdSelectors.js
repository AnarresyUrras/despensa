import { LOC_PANTRY } from '../constants/locations.js';
import { addDays, daysUntil } from '../utils/dates.js';

export const selectByName = (items, q) =>
  items.filter(x => x.name.toLowerCase().includes(q));

export function selectMeals(meals, q, mealSort, mealCat, mealStatus) {
  const list = meals.filter(
    x => x.name.toLowerCase().includes(q) &&
      (!mealCat || x.category === mealCat) &&
      (mealStatus === 'all' ||
        (mealStatus === 'in' ? x.portions > 0 : x.portions <= 0))
  );

  if (mealSort === 'age') {
    list.sort((a, b) => a.date.localeCompare(b.date));
  } else if (mealSort === 'name') {
    list.sort((a, b) => a.name.localeCompare(b.name, 'de'));
  } else if (mealSort === 'cat') {
    list.sort((a, b) =>
      (a.category || 'zzz').localeCompare(b.category || 'zzz', 'de') ||
      a.date.localeCompare(b.date)
    );
  }

  // Empty meals always appear last.
  list.sort((a, b) => (a.portions <= 0) - (b.portions <= 0));

  return list;
}

export const selectCatalog = (catalog, q) =>
  selectByName(catalog, q)
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));

export const selectExpiring = stock =>
  stock
    .filter(x =>
      x.expiry &&
      x.closed + x.opened > 0 &&
      daysUntil(x.expiry) <= 14
    )
    .sort((a, b) => a.expiry.localeCompare(b.expiry));

export function selectHouseholdTotals(data) {
  return {
    lowCount: data.stock.filter(
      s => s.min > 0 && s.closed + s.opened < s.min
    ).length,

    totalPortions: data.freezerMeals.reduce(
      (a, x) => a + Number(x.portions || 0), 0
    ),

    totalStockUnits: data.stock.reduce(
      (a, x) => a + Number(x.closed || 0) + Number(x.opened || 0), 0
    ),

    doneCount: data.shopping.filter(x => x.done).length
  };
}

export function selectPlanDays(todayStr, planByDate = {}) {
  const planned = Object.keys(planByDate).filter(date => date >= todayStr && planByDate[date]).sort();
  let next = todayStr;
  while (planByDate[next]) next = addDays(next, 1);
  return [...planned, next];
}

export const selectPlanByDate = plan =>
  Object.fromEntries(plan.map(p => [p.date, p]));

export function selectPlannedByMeal(plan) {
  const m = {};

  plan.forEach(p => {
    if (!p.done) m[p.mealId] = (m[p.mealId] || 0) + p.portions;
  });

  return m;
}

export const selectCookBySlot = cooks =>
  Object.fromEntries(cooks.map(c => [c.slot, c]));

export const selectCategoryNames = categories =>
  categories.map(c => c.name);

export const selectEffectiveCategory = (stockCat, catNames) =>
  stockCat || catNames[0] || LOC_PANTRY;

export function selectStockGroups(categories, stockFiltered, catNames, search) {
  const groups = categories.map(c => ({
    cat: c,
    items: stockFiltered.filter(x => x.location === c.name)
  }));

  const other = stockFiltered.filter(
    x => !catNames.includes(x.location)
  );

  if (other.length) {
    groups.push({
      cat: { id: '_other', name: 'Sonstige' },
      items: other,
      virtual: true
    });
  }

  return search ? groups.filter(g => g.items.length) : groups;
}
