import demo from '../../data/demo-data.json';

import {
  LOC_PANTRY,
  LOC_FRIDGE,
  LOC_FREEZER,
  LOC_FREEZER_BIG,
  LOC_FREEZER_SMALL
} from '../constants/locations.js';

/* Migration: alte spanische Werte in bestehenden Daten -> Deutsch */
const MIGRATE = {
  Despensa: LOC_PANTRY,
  Speisekammer: LOC_PANTRY,
  Congelador: LOC_FREEZER,
  Nevera: LOC_FRIDGE,
  'Congelador grande': LOC_FREEZER_BIG,
  'Congelador pequeño': LOC_FREEZER_SMALL,
  paquetes: 'Packungen',
  latas: 'Dosen',
  tarros: 'Gläser',
  bolsas: 'Beutel',
  unidades: 'Stück',
  cajas: 'Kartons',
  ud: 'Stk'
};
const tr = v => MIGRATE[v] || v;

/* ---------- Datenmodell ---------- */
// Jede Liste wird in Supabase als einzelne Zeile (Tabelle household_items) gespeichert.
// New domain kinds are additive until the versioned migration and write
// contracts are implemented. Legacy records remain authoritative for legacy workflows.
const BATCH_DOMAIN_KINDS = {
  products: 'product',
  stockBatches: 'stock_batch',
  recipes: 'recipe',
  cookedBatches: 'cooked_batch'
};

export const KINDS = {
  stock: 'stock',
  freezerMeals: 'meal',
  freezerLog: 'log',
  catalog: 'catalog',
  shopping: 'shopping',
  plan: 'plan',
  purchases: 'purchase',
  cooks: 'cook',
  categories: 'cat',
  ...BATCH_DOMAIN_KINDS
};
export const KEY_BY_KIND = Object.fromEntries(
  Object.entries(KINDS).map(([k, v]) => [v, k])
);

const withId = x => ({ ...x, id: x.id || crypto.randomUUID() });

export const defaultCategories = () => [
  { id: 'cat:schrank-1', name: 'Schrank 1' },
  { id: 'cat:schrank-2', name: 'Schrank 2' },
  { id: 'cat:kuehlschrank', name: 'Kühlschrank' }
];

// Preserve new records without deriving dates, quantities or identities from
// legacy rows. Migration and domain validation are separate explicit operations.
const copyDomainRecords = (records = []) => records.map(record => structuredClone(record));

export const normalize = (d = {}) => ({
  products: copyDomainRecords(d.products),
  stockBatches: copyDomainRecords(d.stockBatches),
  recipes: copyDomainRecords(d.recipes),
  cookedBatches: copyDomainRecords(d.cookedBatches),
  cooks: (d.cooks || []).map(withId),
  categories: Array.isArray(d.categories)
    ? d.categories.map(withId)
    : defaultCategories(),
  stock: (d.stock || []).map(s => ({
    min: 0, ean: '', notes: '',
    ...withId(s),
    location: tr(s.location),
    unit: tr(s.unit)
  })),
  freezerMeals: (d.freezerMeals || []).map(m => ({
    category: '', box: '', recipeUrl: '', recipeText: '',
    photoPath: '', pdfPath: '', ingredients: [],
    ...withId(m),
    location: tr(m.location)
  })).map(m => ({
    ...m,
    // small = Anzahl der kleinen (S) Portionen; der Rest sind M-Portionen
    small: Math.max(0, Math.min(Math.round(Number(m.small)) || 0, Number(m.portions) || 0))
  })),
  catalog: (d.catalog || []).map(c => ({
    priceHistory: [], ean: '',
    ...withId(c),
    unit: tr(c.unit),
    defaultLocation: tr(c.defaultLocation)
  })),
  shopping: (d.shopping || []).map(x => ({ qty: 1, ...withId(x) })),
  plan: (d.plan || []).map(withId),
  purchases: (d.purchases || []).map(x => ({ qty: 1, saving: 0, usual: 0, ...withId(x) })),
  freezerLog: (d.freezerLog || [])
    .map(x => ({ scope: 'freezer', ...withId(x) }))
    .sort((a, b) => String(b.ts).localeCompare(String(a.ts)))
});

export const emptyData = () => normalize({});
export const demoData = () => normalize(structuredClone(demo));

export const toRows = (d, hid, client) =>
  Object.entries(KINDS).flatMap(([key, kind]) =>
    (Object.hasOwn(BATCH_DOMAIN_KINDS, key) ? (d[key] ?? []) : d[key]).map(x => ({
      household_id: hid,
      id: x.id,
      kind,
      data: x,
      client
    }))
  );

export const fromRows = rows => {
  const d = Object.fromEntries(Object.keys(KINDS).map(k => [k, []]));
  rows.forEach(r => {
    const k = KEY_BY_KIND[r.kind];
    if (k) d[k].push(r.data);
  });
  return normalize(d);
};
