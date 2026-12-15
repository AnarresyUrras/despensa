import { num } from '../../utils/numbers.js';
import { resolveStock } from '../inventory/stockRules.js';
import { planWholePackageConsumption } from './wholePackageConsumption.js';

export const cleanIngs = list =>
  (list || [])
    .filter(i => i.stockId || i.name)
    .map(i => ({
      stockId: i.stockId,
      name: i.name,
      qty: Math.max(1, Math.round(num(i.qty)) || 1)
    }));

// Zutaten aus dem Vorrat abbuchen (zuerst geöffnete, dann geschlossene Packungen).
// Zutaten, die nicht im Vorrat geführt werden, werden übersprungen.
export function consumeIngredients(d, meal, label, logMove, cookedServings = null) {
  const used = [];
  const missing = [];
  if (Array.isArray(meal.recipeIngredients) && meal.recipeIngredients.length > 0) {
    const proposal = planWholePackageConsumption(meal, d.stock, d.freezerMeals || [], cookedServings);
    for (const ingredient of proposal.ingredients) {
      const stock = d.stock.find(item => item.id === ingredient.stockId);
      // The proposal was calculated from this same mutable snapshot.
      // Never use name fallback or consume open packages for structured recipes.
      stock.closed = Number(stock.closed) - ingredient.qty;
      logMove(d, stock, 'out', ingredient.qty, label, 'stock');
      used.push(`${stock.name} ×${ingredient.qty}`);
    }
    return { used, missing, review: proposal.unresolved };
  }
  for (const ing of meal.ingredients || []) {
    const st = resolveStock(d.stock, ing);
    if (!st) continue;
    let need = Number(ing.qty) || 1;
    const a = Math.min(st.opened, need);
    st.opened -= a;
    if (a > 0 && (Object.hasOwn(st, 'openedRemaining') || Object.hasOwn(st, 'remainingEstimated'))) {
      st.openedRemaining = null;
      st.remainingEstimated = false;
    }
    need -= a;
    const b = Math.min(st.closed, need);
    st.closed -= b;
    need -= b;
    const took = (Number(ing.qty) || 1) - need;
    if (took > 0) {
      logMove(d, st, 'out', took, label, 'stock');
      used.push(`${st.name} ×${took}`);
    }
    if (need > 0) missing.push({ name: st.name, qty: need });
  }
  return { used, missing };
}
