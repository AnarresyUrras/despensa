import { DEFAULT_PORTIONS } from '../../constants/mealPlanning.js';
import { isFreezerIngredient } from '../../domain/freezerItemType.js';
import { fmtDate } from '../../utils/dates.js';
import { applyMealLocations, consumeMealPortions } from '../freezer/mealLocationRules.js';

export const reservedPortions = (plan, mealId, exceptDate) =>
  plan
    .filter(p => !p.done && p.mealId === mealId && p.date !== exceptDate)
    .reduce((a, p) => a + p.portions, 0);

export function savePlanEntry(d, date, mealId, portions) {
  const meal = d.freezerMeals.find(m => m.id === mealId);
  if (!meal || isFreezerIngredient(meal)) return;
  const id = 'plan:' + date; // feste ID: ein Gericht pro Tag, keine Duplikate
  const rec = { id, date, mealId, mealName: meal.name, portions, done: false };
  const e = d.plan.find(x => x.id === id);
  if (e) Object.assign(e, rec);
  else d.plan.push(rec);
}

export function removePlanEntry(d, date) {
  d.plan = d.plan.filter(x => x.id !== 'plan:' + date);
}

export function fillEmptyPlanDays(d, empty) {
  let filled = 0;
  const avail = new Map(d.freezerMeals.map(m => [
    m.id,
    m.portions - d.plan
      .filter(p => !p.done && p.mealId === m.id)
      .reduce((a, p) => a + p.portions, 0)
  ]));
  const cands = d.freezerMeals.filter(item => !isFreezerIngredient(item)).sort((a, b) => a.date.localeCompare(b.date));
  let i = 0;
  for (const dt of empty) {
    let pick = null;
    for (let k = 0; k < cands.length; k++) {
      const c = cands[(i + k) % cands.length];
      if (avail.get(c.id) > 0) {
        pick = c;
        i = (i + k + 1) % cands.length;
        break;
      }
    }
    if (!pick) break;
    const portions = Math.min(DEFAULT_PORTIONS, avail.get(pick.id));
    avail.set(pick.id, avail.get(pick.id) - portions);
    d.plan.push({
      id: 'plan:' + dt, date: dt, mealId: pick.id,
      mealName: pick.name, portions, done: false
    });
    filled++;
  }
  return filled;
}

export function completeLocalPlan(d, planId, logMove) {
  const e = d.plan.find(x => x.id === planId);
  if (!e || e.done) return;
  e.done = true;
  const m = d.freezerMeals.find(x => x.id === e.mealId);
  if (!m) return;
  const n = Math.min(e.portions, m.portions);
  if (n > 0) {
    if (m.portionLocations !== undefined) {
      const result = consumeMealPortions(m, n, d.freezerLayouts);
      applyMealLocations(m, result.meal);
      for (const entry of result.deducted) {
        logMove(d, { ...m, location: entry.location, box: entry.box }, 'out',
          entry.medium + entry.small, 'Geplant: ' + fmtDate(e.date), 'freezer');
      }
      return;
    }
    // Consume medium portions before small portions.
    const medium = m.portions - (m.small || 0);
    const takeS = Math.max(0, n - medium);
    m.portions -= n;
    m.small = Math.max(0, (m.small || 0) - takeS);
    logMove(d, m, 'out', n, 'Geplant: ' + fmtDate(e.date), 'freezer');
  }
}

export function assignCookingSlot(d, slot, mealId) {
  const m = d.freezerMeals.find(x => x.id === mealId);
  if (!m || isFreezerIngredient(m)) return;
  const id = 'cook:' + slot;
  const rec = { id, slot, mealId, name: m.name, instanceId: crypto.randomUUID() };
  const e = d.cooks.find(x => x.id === id);
  if (e) Object.assign(e, rec);
  else d.cooks.push(rec);
}

export function removeCookingSlot(d, slot) {
  d.cooks = d.cooks.filter(x => x.id !== 'cook:' + slot);
}
