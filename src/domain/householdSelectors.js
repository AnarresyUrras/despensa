import { alphabeticalOrder } from '../utils/alphabetical.js';
import { LOC_FREEZER } from '../constants/locations.js';
import { STOCK_FREEZER_OPTION } from './stockFreezerPlacement.js';
import { legacyLocationId } from './legacyLocationSelection.js';
import { isFreezerIngredient } from './freezerItemType.js';
import { addDays, daysUntil } from '../utils/dates.js';

export const selectByName = (items, q) =>
  items.filter(x => x.name.toLowerCase().includes(q));

export function selectMeals(meals, q, mealSort, mealCat, mealStatus, locale = 'de') {
  const list = meals.filter(
    x => x.name.toLowerCase().includes(q) &&
      (!mealCat || x.category === mealCat) &&
      (mealStatus === 'all' ||
        (mealStatus === 'in' ? x.portions > 0 : x.portions <= 0))
  );

  if (mealSort === 'age') {
    list.sort((a, b) => a.date.localeCompare(b.date));
  } else if (mealSort === 'name') {
    list.sort(alphabeticalOrder(locale));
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

export const selectCatalog = (catalog, q, locale = 'de') =>
  selectByName(catalog, q)
    .sort(alphabeticalOrder(locale));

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
      (a, x) => a + (isFreezerIngredient(x) ? 0 : Number(x.portions || 0)), 0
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

// Legacy stock labels are resolved at this boundary. A duplicate or
// unknown label is shown under Other, not assigned to several locations.
export function selectStockGroups(locations, stockFiltered, search) {
  const items = new Map(locations.map(location => [location.id, []]));
  const other = [];
  const frozen = [];
  const freezerId = legacyLocationId(locations, LOC_FREEZER);
  for (const stock of stockFiltered) {
    if (stock.freezerBoxId && !freezerId) {
      frozen.push(stock);
      continue;
    }
    const id = legacyLocationId(locations, stock.location);
    if (items.has(id)) items.get(id).push(stock);
    else other.push(stock);
  }
  // Keep the existing kitchen/pantry presentation shape until v2 activation.
  const groups = locations.map(location => ({ cat: location, items: items.get(location.id) }));
  if (frozen.length) groups.push({ cat: { id: STOCK_FREEZER_OPTION, name: LOC_FREEZER + ' (TK)' }, items: frozen, virtual: true });
  if (other.length) groups.push({ cat: { id: '_other', name: 'Sonstige' }, items: other, virtual: true });
  return search ? groups.filter(group => group.items.length) : groups;
}
