import demo from '../../data/demo-data.json';

import { LEGACY_STORAGE_NAME_ALIASES } from '../constants/locations.js';
import { createLegacyStorageCategories } from './storageLocations.js';
import { isNormalizedStorageRow } from './normalizedHousehold.js';

/* Migration: alte spanische Werte in bestehenden Daten -> Deutsch */
const MIGRATE = {
  ...LEGACY_STORAGE_NAME_ALIASES,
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
  freezerLayouts: 'freezer_layout',
  kitchenLayouts: 'kitchen_layout'
};
export const KEY_BY_KIND = Object.fromEntries(
  Object.entries(KINDS).map(([k, v]) => [v, k])
);

const withId = x => ({ ...x, id: x.id || crypto.randomUUID() });

// Preserve the old row contract until the coordinated cloud migration.
export const defaultCategories = createLegacyStorageCategories;

function assertLegacyHousehold(data) {
  if (data.storageVersion === 2 || Object.hasOwn(data, 'locations') || Object.hasOwn(data, 'products') ||
      data.stock?.some(item => isNormalizedStorageRow({ kind: 'stock', data: item }))) {
    throw new TypeError('Normalized household requires the version-2 storage reader');
  }
}

export const normalize = (d = {}) => {
  assertLegacyHousehold(d);
  return ({
  kitchenLayouts: Array.isArray(d.kitchenLayouts) ? d.kitchenLayouts : [],
  freezerLayouts: (d.freezerLayouts || []).map(withId),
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
};

export const emptyData = () => normalize({});
export const demoData = () => normalize(structuredClone(demo));

export const toRows = (d, hid, client) => {
  assertLegacyHousehold(d);
  return Object.entries(KINDS).flatMap(([key, kind]) =>
    d[key].map(x => ({
      household_id: hid,
      id: x.id,
      kind,
      data: x,
      client
    }))
  );
};

export const fromRows = rows => {
  const d = Object.fromEntries(Object.keys(KINDS).map(k => [k, []]));
  rows.forEach(r => {
    if (isNormalizedStorageRow(r)) throw new TypeError('Normalized household requires the version-2 storage reader');
    const k = KEY_BY_KIND[r.kind];
    if (k) d[k].push(r.data);
  });
  return normalize(d);
};
