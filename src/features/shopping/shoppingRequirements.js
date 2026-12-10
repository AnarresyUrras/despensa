import { resolveStock } from '../inventory/stockRules.js';
import { normName } from '../../utils/names.js';

// Zutaten, die für die Wochenrezepte gebraucht werden
export function computeNeeds(d) {
  const byStock = new Map();
  const free = new Map();

  for (const c of d.cooks || []) {
    const m = d.freezerMeals.find(x => x.id === c.mealId);
    if (!m) continue;
    for (const ing of m.ingredients || []) {
      const qty = Number(ing.qty) || 1;
      const st = resolveStock(d.stock, ing);
      if (st) {
        const e = byStock.get(st.id) || { need: 0, recipes: new Set() };
        e.need += qty;
        e.recipes.add(m.name);
        byStock.set(st.id, e);
      } else if (normName(ing.name)) {
        const key = normName(ing.name);
        const e = free.get(key) || { name: ing.name.trim(), need: 0, recipes: new Set() };
        e.need += qty;
        e.recipes.add(m.name);
        free.set(key, e);
      }
    }
  }
  return { byStock, free };
}

/* Automatische Einkaufsliste: Mindestbestand + fehlende Zutaten der Wochenrezepte.
   Feste IDs (auto:<stockId> bzw. rez:<name>), damit zwei Geräte keine Duplikate erzeugen. */
export function syncAutoShopping(d) {
  const { byStock, free } = computeNeeds(d);
  const stockIds = new Set(d.stock.map(s => s.id));

  for (const s of d.stock) {
    const min = Number(s.min) || 0;
    const total = Number(s.closed || 0) + Number(s.opened || 0);
    const rec = byStock.get(s.id);
    const recNeed = rec ? rec.need : 0;
    const buy = Math.max(0, recNeed + min - total);
    const id = 'auto:' + s.id;
    const item = d.shopping.find(x => x.id === id);

    if (buy > 0) {
      const parts = [];
      if (recNeed > 0) parts.push('Rezept: ' + [...rec.recipes].join(', '));
      if (min > 0 && total - recNeed < min) parts.push('Mindestbestand');
      const note = parts.join(' · ');

      if (item) {
        item.done = false;
        item.qty = buy;
        item.name = s.name;
        item.note = note;
      } else {
        d.shopping.push({
          id, name: s.name, done: false, qty: buy,
          stockId: s.id, auto: true, note
        });
      }
    } else if (item && !item.done) {
      d.shopping = d.shopping.filter(x => x.id !== id);
    }
  }

  for (const [key, e] of free) {
    const id = 'rez:' + key;
    const item = d.shopping.find(x => x.id === id);
    const note = 'Rezept: ' + [...e.recipes].join(', ');
    if (!item) {
      d.shopping.push({ id, name: e.name, done: false, qty: e.need, auto: true, note });
    } else if (!item.done) {
      item.qty = e.need;
      item.name = e.name;
      item.note = note;
    }
  }

  d.shopping = d.shopping.filter(x => {
    if (!x.auto) return true;
    if (x.id.startsWith('rez:')) return free.has(x.id.slice(4));
    return x.done || stockIds.has(x.stockId);
  });
}
