import { localDay } from '../../utils/dates.js';

const uniqJoin = (a, b, sep) =>
  [...new Set([...(a || '').split(sep), ...(b || '').split(sep)].filter(Boolean))].join(sep);

// Bewegungen desselben Tages und Produkts (gleiche Richtung) zusammenfassen
export function groupLog(entries) {
  const map = new Map();
  for (const e of entries) {
    const key = e.type === 'move' ? e.id : [e.scope, e.type, e.name, localDay(e.ts)].join('|');
    const g = map.get(key);
    if (!g) {
      map.set(key, { ...e, count: e.count || 1 });
    } else {
      g.qty += e.qty;
      g.count += e.count || 1;
      if (String(e.ts) > String(g.ts)) {
        g.ts = e.ts;
        g.location = e.location;
      }
      g.note = uniqJoin(g.note, e.note, ' · ');
      g.by = uniqJoin(g.by, e.by, ', ');
    }
  }
  return [...map.values()].sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
}

export function recordMovement(localMode, userName, d, item, type, qty, note = '', scope = 'freezer') {
  if (!qty) return;
  const ts = new Date().toISOString();
  const day = localDay(ts);

  // Gleicher Tag + gleiches Produkt + gleiche Richtung -> Menge aufsummieren
  const ex = localMode && d.freezerLog.find(
    x => !String(x.id).startsWith('op:') && x.scope === scope && x.type === type &&
      x.name === item.name && localDay(x.ts) === day
  );

  if (ex) {
    ex.qty += qty;
    ex.count = (ex.count || 1) + 1;
    ex.ts = ts;
    ex.location = item.location;
    ex.note = uniqJoin(ex.note, note, ' · ');
    ex.by = uniqJoin(ex.by, userName, ', ');
  } else {
    d.freezerLog.unshift({
      id: crypto.randomUUID(),
      ts,
      scope,
      type, // 'in' | 'out'
      name: item.name,
      qty,
      count: 1,
      unit: scope === 'stock' ? (item.unit || '') : 'Portionen',
      location: item.location,
      note,
      by: userName
    });
  }
  // Cloud history is append-only; retention needs a separate coordinated policy.
  if (localMode) {
    let n = 0;
    d.freezerLog = d.freezerLog.filter(x => x.scope !== scope || ++n <= 500);
  }
}
