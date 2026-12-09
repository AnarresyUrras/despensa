import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@supabase/supabase-js';
import {
  Archive, Snowflake, Tags, ShoppingCart, LayoutDashboard,
  Plus, Search, Minus, Trash2, Check, Cloud, CloudOff,
  LogOut, RefreshCw, Package, AlertTriangle, ArrowDownToLine,
  ArrowUpFromLine, History, Pencil, X, ScanLine, ExternalLink, Clock, FileText, Wallet
} from 'lucide-react';
import demo from '../data/demo-data.json';
import {
  DEMO_CACHE_KEY,
  getHouseholdCacheKey,
  readCache,
  writeCache
} from './services/localCache.js';
import { createInventoryAdjustment, confirmInventoryAdjustment, readInventoryAdjustment, isRejectedAdjustment } from './services/inventoryOperations.js';
import { completeMealPlan, planCompletionRows, readPlanCompletion } from './services/mealPlanOperations.js';
import { loadHouseholdPages, waitForCloudSubscription } from './services/cloudPagination.js';
import { createInventoryWorkflow, confirmInventoryWorkflow, workflowRecords, readInventoryWorkflow, inventoryEditPayload } from './services/inventoryWorkflows.js';

const URL = import.meta.env.VITE_SUPABASE_URL;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const supabase = URL && KEY ? createClient(URL, KEY) : null;

const BUCKET = 'household-files';

/* ---------- Konstanten (Deutsch) ---------- */
const LOC_PANTRY = 'Schrank 1';
const LOC_FRIDGE = 'Kühlschrank';
const LOC_FREEZER = 'Gefrierschrank';
const LOC_FREEZER_BIG = 'Großer Gefrierschrank';
const LOC_FREEZER_SMALL = 'Kleiner Gefrierschrank';

const MEAL_LOCATIONS = [LOC_FREEZER_BIG, LOC_FREEZER_SMALL];
const STOCK_UNITS = ['Packungen', 'Dosen', 'Gläser', 'Beutel', 'Stück', 'Kartons'];
const CATALOG_UNITS = ['g', 'ml', 'Stk'];
const SHOPS = ['Rewe', 'Kaufland', 'Lidl', 'Norma'];
const PURCHASE_SHOPS = [...SHOPS, 'Aldi', 'Andere'];
const SHOP_COLORS = {
  Rewe: '#d32f2f',      // rot
  Kaufland: '#7b1e3a',  // granat
  Lidl: '#1565c0',      // blau
  Aldi: '#1565c0',      // blau
  Norma: '#f9c800',     // gelb
  Andere: '#9e9e9e'
};
const shopColor = sh => SHOP_COLORS[sh] || '#9e9e9e';
const shopKeys = byShop =>
  Object.keys(byShop).sort((a, b) => {
    const ia = PURCHASE_SHOPS.indexOf(a);
    const ib = PURCHASE_SHOPS.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
const COOK_SLOTS = 2;
const PLAN_DAYS = 10;
const DEFAULT_PORTIONS = 2;
const MEAL_CATS = [
  'Suppe', 'Eintopf', 'Fleisch', 'Fisch', 'Vegetarisch',
  'Sauce', 'Brot & Gebäck', 'Dessert', 'Sonstiges'
];

/* Felder für die generischen Bearbeitungsformulare */
const stockFields = cats => [
  ['name', 'Produkt', 'text'],
  ['location', 'Kategorie', 'select', cats],
  ['closed', 'Geschlossene Packungen', 'number'],
  ['opened', 'Geöffnete Packungen', 'number'],
  ['unit', 'Einheit', 'select', STOCK_UNITS],
  ['expiry', 'MHD', 'date'],
  ['min', 'Mindestbestand (0 = aus)', 'number'],
  ['notes', 'Notizen', 'text']
];
const MEAL_FIELDS = [
  ['name', 'Name des Gerichts', 'text'],
  ['date', 'Zubereitungsdatum', 'date'],
  ['portionsM', 'Portionen M (normal)', 'number'],
  ['portionsS', 'Portionen S (klein)', 'number'],
  ['location', 'Lagerort', 'select', MEAL_LOCATIONS],
  ['box', 'Box', 'text'],
  ['category', 'Kategorie', 'select', ['', ...MEAL_CATS]],
  ['recipeUrl', 'Rezept-Link', 'text'],
  ['recipeText', 'Rezepttext / Notizen', 'textarea']
];
const catalogFields = cats => [
  ['name', 'Name', 'text'],
  ['packSize', 'Packungsgröße', 'number'],
  ['unit', 'Einheit', 'select', CATALOG_UNITS],
  ['usualPrice', 'Üblicher Preis (€)', 'number'],
  ['bestPrice', 'Bester Preis (€)', 'number'],
  ['targetPrice', 'Zielpreis (€)', 'number'],
  ['defaultLocation', 'Üblicher Lagerort', 'select', cats]
];
const SHOPPING_FIELDS = [
  ['name', 'Produkt', 'text'],
  ['qty', 'Menge', 'number']
];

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
const KINDS = {
  stock: 'stock',
  freezerMeals: 'meal',
  freezerLog: 'log',
  catalog: 'catalog',
  shopping: 'shopping',
  plan: 'plan',
  purchases: 'purchase',
  cooks: 'cook',
  categories: 'cat'
};
const KEY_BY_KIND = Object.fromEntries(
  Object.entries(KINDS).map(([k, v]) => [v, k])
);
const CLIENT_ID = crypto.randomUUID(); // um eigene Realtime-Echos zu ignorieren

const withId = x => ({ ...x, id: x.id || crypto.randomUUID() });

const defaultCategories = () => [
  { id: 'cat:schrank-1', name: 'Schrank 1' },
  { id: 'cat:schrank-2', name: 'Schrank 2' },
  { id: 'cat:kuehlschrank', name: 'Kühlschrank' }
];

const normalize = (d = {}) => ({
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

const emptyData = () => normalize({});
const demoData = () => normalize(structuredClone(demo));

const toRows = (d, hid) =>
  Object.entries(KINDS).flatMap(([key, kind]) =>
    d[key].map(x => ({
      household_id: hid,
      id: x.id,
      kind,
      data: x,
      client: CLIENT_ID
    }))
  );

const fromRows = rows => {
  const d = Object.fromEntries(Object.keys(KINDS).map(k => [k, []]));
  rows.forEach(r => {
    const k = KEY_BY_KIND[r.kind];
    if (k) d[k].push(r.data);
  });
  return normalize(d);
};

/* ---------- Hilfsfunktionen ---------- */
const euro = n => Number(n || 0).toLocaleString('de-DE', {
  style: 'currency',
  currency: 'EUR'
});
const today = () => {
  const n = new Date();
  return new Date(n.getTime() - n.getTimezoneOffset() * 60000)
    .toISOString().slice(0, 10);
};
const daysSince = d => Math.floor(
  (Date.now() - new Date(d + 'T00:00:00').getTime()) / 86400000
);
const daysUntil = d => Math.round(
  (new Date(d + 'T00:00:00').getTime() -
    new Date(today() + 'T00:00:00').getTime()) / 86400000
);
const fmtDate = d =>
  d ? new Date(d + 'T00:00:00').toLocaleDateString('de-DE') : '';
const fmtDateTime = iso =>
  new Date(iso).toLocaleString('de-DE', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  });
const num = v => Math.max(0, Number(String(v ?? '').replace(',', '.')) || 0);
const parsePrice = s => Number(String(s || '').replace(',', '.')) || 0;

const BASE_UNITS = {
  g: { factor: 1000, label: 'kg' },
  ml: { factor: 1000, label: 'l' },
  Stk: { factor: 1, label: 'Stk' }
};
const fmtUnitPrice = (price, size, unit) => {
  const b = BASE_UNITS[unit] || { factor: 1, label: unit };
  const s = Number(size) || 1;
  return euro((price / s) * b.factor) + ' / ' + b.label;
};

const ageKey = d => {
  const n = daysSince(d);
  return n > 180 ? 'old' : n > 90 ? 'mid' : 'new';
};
const AGE_COLOR = { old: '#c62828', mid: '#f9a825', new: '#2e7d32' };
const AGE_LABEL = { old: '> 6 Monate', mid: '> 3 Monate', new: '' };

const expiryInfo = d => {
  if (!d) return null;
  const n = daysUntil(d);
  if (n < 0) return { kind: 'bad', text: `abgelaufen (${-n} T.)` };
  if (n === 0) return { kind: 'bad', text: 'läuft heute ab' };
  if (n <= 3) return { kind: 'bad', text: `noch ${n} T.` };
  if (n <= 14) return { kind: 'warn', text: `noch ${n} T.` };
  return null;
};

const BADGE = {
  bad: { background: '#fde8e8', color: '#b42318' },
  warn: { background: '#fff4d6', color: '#8a5a00' },
  info: { background: '#e6f0ea', color: '#2f6f4f' }
};
const badgeStyle = kind => ({
  ...BADGE[kind],
  fontSize: 12,
  padding: '2px 8px',
  borderRadius: 999,
  marginLeft: 6,
  whiteSpace: 'nowrap'
});
const chipStyle = on => ({
  padding: '4px 12px',
  borderRadius: 999,
  border: '1px solid #c9ccc2',
  background: on ? '#2f6f4f' : '#fff',
  color: on ? '#fff' : 'inherit',
  cursor: 'pointer',
  fontSize: 13
});

const defaultStock = (name, location = LOC_PANTRY) => ({
  id: crypto.randomUUID(),
  name,
  location,
  closed: 0,
  opened: 0,
  unit: 'Packungen',
  expiry: '',
  notes: '',
  min: 0,
  ean: ''
});

const normName = x => String(x || '').trim().toLowerCase();

// Zutat -> Vorratsprodukt (per ID oder gleichem Namen)
function resolveStock(stock, ing) {
  return (
    stock.find(x => x.id === ing.stockId) ||
    (ing.name ? stock.find(x => normName(x.name) === normName(ing.name)) : undefined)
  );
}

// Zutaten, die für die Wochenrezepte gebraucht werden
function computeNeeds(d) {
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
function syncAutoShopping(d) {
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

/* Open Food Facts: Produktdaten zu einem Barcode */
async function lookupEan(ean) {
  try {
    const r = await fetch(
      `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(ean)}.json` +
      '?fields=product_name,product_name_de,brands,product_quantity,product_quantity_unit'
    );
    const j = await r.json();
    if (j.status !== 1 || !j.product) return null;
    const p = j.product;
    const base = (p.product_name_de || p.product_name || '').trim();
    const unit = p.product_quantity_unit;
    return {
      name: base, // generischer Name ohne Marke
      size: Number(p.product_quantity) || '',
      unit: unit === 'g' || unit === 'ml' ? unit : 'Stk'
    };
  } catch {
    return null;
  }
}

const fileError = (f, kind) => {
  if (kind === 'pdf') {
    if (f.type !== 'application/pdf') return 'Bitte eine PDF-Datei auswählen.';
    if (f.size > 15 * 1024 * 1024) return 'Das PDF darf höchstens 15 MB groß sein.';
    return '';
  }
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) {
    return 'Ungültiges Format. Bitte JPG, PNG oder WebP verwenden.';
  }
  if (f.size > 10 * 1024 * 1024) {
    return 'Das Foto darf höchstens 10 MB groß sein.';
  }
  return '';
};

const addDays = (iso, n) => {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString().slice(0, 10);
};
const localDay = iso => {
  const t = new Date(iso);
  return new Date(t.getTime() - t.getTimezoneOffset() * 60000)
    .toISOString().slice(0, 10);
};
const uniqJoin = (a, b, sep) =>
  [...new Set([...(a || '').split(sep), ...(b || '').split(sep)].filter(Boolean))].join(sep);

// Bewegungen desselben Tages und Produkts (gleiche Richtung) zusammenfassen
function groupLog(entries) {
  const map = new Map();
  for (const e of entries) {
    const key = [e.scope, e.type, e.name, localDay(e.ts)].join('|');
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

const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const dayLabel = iso => {
  const d = new Date(iso + 'T00:00:00');
  return `${WEEKDAYS[d.getDay()]}, ${d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })}`;
};
const shiftMonth = (ym, n) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const monthLabel = ym => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
};
const monthShort = ym => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('de-DE', { month: 'short' });
};
const cleanIngs = list =>
  (list || [])
    .filter(i => i.stockId || i.name)
    .map(i => ({
      stockId: i.stockId,
      name: i.name,
      qty: Math.max(1, Math.round(num(i.qty)) || 1)
    }));

/* ---------- Kleine Komponenten ---------- */

const UNIT_RE = /^(?:[\d.,/½¼¾]+\s*(?:-\s*[\d.,/½¼¾]+\s*)?)?(?:(?:g|kg|mg|ml|l|cl|el|tl|stk\.?|stück|dose|dosen|pck\.?|pkg\.?|packung(?:en)?|bund|prise|zehen?|scheiben?|becher|tasse|tassen|glas|gläser)\b\.?\s*)?/i;

// Zutatenliste (eine Zutat pro Zeile) -> Zutaten, Namen aus dem Vorrat werden zugeordnet
function parseIngredients(text, stock) {
  const out = [];
  const seen = new Set();
  for (let line of String(text || '').split(/\r?\n|;/)) {
    line = line.replace(/^[\s•\-–*·]+/, '').trim();
    if (!line) continue;
    const name = line
      .replace(UNIT_RE, '')
      .replace(/\(.*?\)/g, '')
      .replace(/,.*$/, '')
      .trim();
    if (name.length < 2) continue;
    const key = normName(name);
    if (seen.has(key)) continue;
    seen.add(key);
    const st = stock.find(x => {
      const n = normName(x.name);
      return n.includes(key) || key.includes(n);
    });
    out.push(
      st
        ? { stockId: st.id, name: st.name, qty: 1 }
        : { stockId: '', name, qty: 1 }
    );
  }
  return out;
}

function IngredientsEditor({ stock, value, onChange }) {
  const [paste, setPaste] = useState('');
  const set = (i, patch) =>
    onChange(value.map((x, k) => (k === i ? { ...x, ...patch } : x)));

  const importText = () => {
    const list = parseIngredients(paste, stock);
    if (!list.length) return;
    const have = new Set(value.map(v => normName(v.name)));
    onChange([...value, ...list.filter(x => !have.has(normName(x.name)))]);
    setPaste('');
  };

  return (
    <div style={{ margin: '10px 0' }}>
      <b style={{ fontSize: 14 }}>
        Zutaten (Menge in Packungen) – werden mit dem Vorrat verglichen
      </b>

      {value.map((ing, i) => (
        <div key={i} style={{ display: 'flex', gap: 8, margin: '6px 0', flexWrap: 'wrap' }}>
          <select
            value={ing.stockId}
            onChange={e => {
              const st = stock.find(x => x.id === e.target.value);
              set(i, { stockId: e.target.value, name: st?.name || ing.name });
            }}
          >
            <option value="">Anderes Produkt (nicht im Vorrat)</option>
            {ing.stockId && !stock.some(s => s.id === ing.stockId) && (
              <option value={ing.stockId}>{ing.name} (gelöscht)</option>
            )}
            {stock.map(st => (
              <option key={st.id} value={st.id}>{st.name} ({st.location})</option>
            ))}
          </select>

          {!ing.stockId && (
            <input
              placeholder="Name der Zutat"
              value={ing.name}
              onChange={e => set(i, { name: e.target.value })}
            />
          )}

          <input
            type="number"
            min="1"
            step="1"
            title="Menge"
            style={{ width: 70 }}
            value={ing.qty}
            onChange={e => set(i, { qty: e.target.value })}
          />

          <button
            type="button"
            className="icon-btn"
            title="Zutat entfernen"
            onClick={() => onChange(value.filter((_, k) => k !== i))}
          >
            <X size={16}/>
          </button>
        </div>
      ))}

      <button
        type="button"
        className="secondary"
        onClick={() => onChange([...value, { stockId: '', name: '', qty: 1 }])}
      >
        <Plus size={15}/> Zutat
      </button>

      <details style={{ marginTop: 8 }}>
        <summary style={{ cursor: 'pointer', fontSize: 14 }}>
          Zutatenliste einfügen (z. B. aus Chefkoch kopiert)
        </summary>
        <textarea
          rows={5}
          placeholder={'200 g Linsen\n2 Zwiebeln\n1 EL Öl'}
          value={paste}
          onChange={e => setPaste(e.target.value)}
          style={{ marginTop: 6 }}
        />
        <button type="button" className="secondary" onClick={importText}>
          Zutaten übernehmen
        </button>
        <small className="muted" style={{ display: 'block' }}>
          Eine Zutat pro Zeile. Mengen werden als 1 Packung angesetzt, Namen aus dem
          Vorrat werden automatisch zugeordnet. Bitte danach kurz prüfen.
        </small>
      </details>
    </div>
  );
}

function CookPicker({ slot, current, meals, stock, fileUrls, onPick, onCreate, onClose, message, saving }) {
  const [mode, setMode] = useState('pick'); // 'pick' | 'new'
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: '', recipeUrl: '' });
  const [photo, setPhoto] = useState(null);
  const [pdf, setPdf] = useState(null);
  const [ings, setIngs] = useState([]);

  const list = [...meals]
    .filter(m => m.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));

  const submit = async e => {
    e.preventDefault();
    if (!form.name.trim() || busy || saving) return;
    setBusy(true);
    const id = await onCreate({ ...form, photo, pdf, ingredients: ings });
    setBusy(false);
    if (id) {
      setMode('pick');
      setForm({ name: '', recipeUrl: '' });
      setPhoto(null);
      setPdf(null);
      setIngs([]);
      onPick(id);
    }
  };

  return (
    <div
      style={{
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,.6)', zIndex: 1000,
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12
      }}
    >
      <div
        className="card"
        style={{
          background: '#fff', maxWidth: 560, width: '100%',
          maxHeight: '90vh', overflowY: 'auto', padding: 16
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <b style={{ fontSize: 17 }}>Rezept für „Kochen {slot}“</b>
          <button type="button" className="icon-btn" disabled={busy || saving} onClick={onClose}>
            <X size={18}/>
          </button>
        </div>

        {message && <p className="notice" role="status">{message}</p>}
        <div style={{ display: 'flex', gap: 8, margin: '10px 0' }}>
          <button
            type="button"
            className={mode === 'pick' ? 'primary' : 'secondary'}
            disabled={busy || saving} onClick={() => setMode('pick')}
          >
            Vorhandenes Rezept
          </button>
          <button
            type="button"
            className={mode === 'new' ? 'primary' : 'secondary'}
            disabled={busy || saving} onClick={() => setMode('new')}
          >
            <Plus size={15}/> Neues Rezept
          </button>
        </div>

        {mode === 'pick' && (
          <>
            <input
              placeholder="Rezept suchen…"
              value={q}
              onChange={e => setQ(e.target.value)}
              style={{ marginBottom: 8 }}
            />

            {!list.length && <p className="muted">Keine Rezepte gefunden.</p>}

            {list.map(m => {
              const url = fileUrls[m.photoPath];
              const n = (m.ingredients || []).length;
              const on = current?.mealId === m.id;
              return (
                <button
                  type="button"
                  key={m.id}
                  disabled={busy || saving} onClick={() => onPick(m.id)}
                  style={{
                    display: 'flex', gap: 10, alignItems: 'center', width: '100%',
                    textAlign: 'left', padding: 8, marginBottom: 6, borderRadius: 10,
                    cursor: 'pointer', color: 'inherit',
                    border: on ? '2px solid #2f6f4f' : '1px solid #dfe2d8',
                    background: on ? '#eef6f0' : '#fff'
                  }}
                >
                  {url
                    ? <img src={url} alt="" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 8 }}/>
                    : <Snowflake size={26}/>}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <b>{m.name}</b>
                    <small style={{ display: 'block' }}>
                      {m.category ? m.category + ' · ' : ''}
                      {m.portions > 0 ? `${m.portions} Portionen im Gefrierschrank` : 'nicht im Gefrierschrank'}
                    </small>
                  </div>
                  <span style={badgeStyle(n ? 'info' : 'warn')}>
                    {n ? `${n} Zutaten` : 'keine Zutaten'}
                  </span>
                </button>
              );
            })}
          </>
        )}

        {mode === 'new' && (
          <form onSubmit={submit}>
            <fieldset disabled={busy || saving} style={{ border: 0, padding: 0, margin: 0 }}>
            <div className="form-grid">
              <label>
                Name des Rezepts
                <input
                  required
                  value={form.name}
                  onChange={e => setForm({ ...form, name: e.target.value })}
                  placeholder="z. B. Linseneintopf"
                />
              </label>

              <label>
                Rezept-Link (optional)
                <input
                  value={form.recipeUrl}
                  onChange={e => setForm({ ...form, recipeUrl: e.target.value })}
                  placeholder="z. B. chefkoch.de/…"
                />
              </label>

              <label>
                Foto (optional)
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={e => setPhoto(e.target.files?.[0] || null)}
                />
              </label>

              <label>
                PDF (optional)
                <input
                  type="file"
                  accept="application/pdf"
                  onChange={e => setPdf(e.target.files?.[0] || null)}
                />
              </label>
            </div>

            <IngredientsEditor stock={stock} value={ings} onChange={setIngs}/>

            <button className="primary" disabled={busy}>
              <Check size={16}/> {busy ? 'Speichern…' : 'Rezept speichern und wählen'}
            </button>
            </fieldset>
          </form>
        )}
      </div>
    </div>
  );
}

function PlanPicker({ day, current, meals, availableOf, fileUrls, expiring, onSave, onRemove, onClose, saving, message }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(current?.mealId || '');
  const [portions, setPortions] = useState(String(current?.portions || DEFAULT_PORTIONS));

  const list = meals
    .map(m => ({ m, avail: availableOf(m) }))
    .filter(x => x.avail > 0 || x.m.id === current?.mealId)
    .sort((a, b) => a.m.date.localeCompare(b.m.date));
  const suggested = new Set(list.slice(0, 3).map(x => x.m.id));
  const shown = list.filter(x => x.m.name.toLowerCase().includes(q.toLowerCase()));
  const selected = list.find(x => x.m.id === sel);
  const maxP = selected ? Math.max(1, selected.avail) : 1;
  const p = Math.min(maxP, Math.max(1, Math.round(Number(portions) || 1)));

  return (
    <div
      style={{
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,.6)', zIndex: 1000,
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12
      }}
    >
      <div
        className="card"
        style={{
          background: '#fff', maxWidth: 520, width: '100%',
          maxHeight: '88vh', overflowY: 'auto', padding: 16
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <b style={{ fontSize: 17 }}>Essen planen · {dayLabel(day)}</b>
          <button type="button" className="icon-btn" disabled={saving} onClick={onClose}>
            <X size={18}/>
          </button>
        </div>

        {message && <p className="notice" role="status">{message}</p>}
        {expiring.length > 0 && (
          <p className="muted" style={{ fontSize: 13 }}>
            <Clock size={13}/> Läuft bald ab im Vorrat:{' '}
            {expiring.slice(0, 5).map(x => x.name).join(', ')}
          </p>
        )}

        <p className="muted" style={{ fontSize: 13, margin: '4px 0 8px' }}>
          ★ = Vorschlag: die ältesten Gerichte zuerst verbrauchen.
        </p>

        <input
          placeholder="Gericht suchen…"
          value={q}
          onChange={e => setQ(e.target.value)}
          style={{ marginBottom: 8 }}
        />

        {!shown.length && (
          <p className="muted">Keine Gerichte mit freien Portionen gefunden.</p>
        )}

        {shown.map(({ m, avail }) => {
          const age = ageKey(m.date);
          const url = fileUrls[m.photoPath];
          const on = sel === m.id;
          return (
            <button
              type="button"
              key={m.id}
              onClick={() => {
                setSel(m.id);
                setPortions(String(Math.min(DEFAULT_PORTIONS, Math.max(1, avail))));
              }}
              style={{
                display: 'flex', gap: 10, alignItems: 'center', width: '100%',
                textAlign: 'left', padding: 8, marginBottom: 6, borderRadius: 10,
                cursor: 'pointer', color: 'inherit',
                border: on ? '2px solid #2f6f4f' : '1px solid #dfe2d8',
                background: on ? '#eef6f0' : '#fff'
              }}
            >
              {url
                ? <img src={url} alt="" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 8 }}/>
                : <Snowflake size={26}/>}

              <div style={{ flex: 1, minWidth: 0 }}>
                <b>{m.name}</b>
                {!q && suggested.has(m.id) && (
                  <span style={badgeStyle('info')}>★ Vorschlag</span>
                )}
                <small style={{ display: 'block' }}>
                  <span
                    style={{
                      display: 'inline-block', width: 8, height: 8, borderRadius: '50%',
                      marginRight: 5, background: AGE_COLOR[age]
                    }}
                  />
                  {daysSince(m.date)} Tage{m.category ? ' · ' + m.category : ''}
                  {m.small > 0 ? ` · ${m.portions - m.small}× M, ${m.small}× S` : ''}
                </small>
              </div>

              <span style={{ whiteSpace: 'nowrap', fontSize: 13 }}>{avail} frei</span>
            </button>
          );
        })}

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 }}>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            Portionen
            <input
              type="number"
              min="1"
              max={maxP}
              style={{ width: 70 }}
              value={portions}
              disabled={!selected}
              onChange={e => setPortions(e.target.value)}
            />
          </label>

          <button
            type="button"
            className="primary"
            disabled={!selected || saving}
            onClick={() => onSave(sel, p)}
          >
            <Check size={16}/> Speichern
          </button>

          {current && (
            <button type="button" className="secondary" disabled={saving} onClick={onRemove}>
              <Trash2 size={15}/> Entfernen
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function EditForm({ fields, initial, onSave, onCancel, extra, busy }) {
  const [f, setF] = useState(() =>
    Object.fromEntries(fields.map(([k]) => [k, initial[k] ?? '']))
  );
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));

  return (
    <form
      className="form-card card"
      onSubmit={e => { e.preventDefault(); onSave(f); }}
    >
      <h2><Pencil size={18}/> Bearbeiten</h2>

      <div className="form-grid">
        {fields.map(([k, label, type, opts]) => (
          <label key={k}>
            {label}
            {type === 'select' ? (
              <select value={f[k]} onChange={e => set(k, e.target.value)}>
                {[...new Set([f[k], ...opts])].map(o => (
                  <option key={o} value={o}>{o || '–'}</option>
                ))}
              </select>
            ) : type === 'textarea' ? (
              <textarea
                rows={3}
                value={f[k]}
                onChange={e => set(k, e.target.value)}
              />
            ) : (
              <input
                type={type}
                step={type === 'number' ? 'any' : undefined}
                min={type === 'number' ? '0' : undefined}
                value={f[k]}
                onChange={e => set(k, e.target.value)}
              />
            )}
          </label>
        ))}
      </div>

      {extra}

      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <button className="primary" disabled={busy}>
          <Check size={16}/> {busy ? 'Speichern…' : 'Speichern'}
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          <X size={16}/> Abbrechen
        </button>
      </div>
    </form>
  );
}

function LogList({ entries, empty }) {
  if (!entries.length) return <p className="muted">{empty}</p>;

  return entries.map(x => (
    <div className="item-row card" key={x.id}>
      <div className="item-main">
        {x.type === 'in'
          ? <ArrowDownToLine style={{ color: '#2e7d32' }}/>
          : <ArrowUpFromLine style={{ color: '#c62828' }}/>}

        <div>
          <b>{x.name}</b>
          <small>
            {x.count > 1 ? fmtDate(localDay(x.ts)) : fmtDateTime(x.ts)} · {x.location}
            {x.count > 1 ? ` · ${x.count} Buchungen` : ''}
            {x.by ? ' · ' + x.by : ''}
            {x.note ? ' · ' + x.note : ''}
          </small>
        </div>
      </div>

      <div className="portion">
        <b style={{ color: x.type === 'in' ? '#2e7d32' : '#c62828' }}>
          {x.type === 'in' ? '+' : '−'}{x.qty}
        </b>
        <small>{x.unit || 'Portionen'}</small>
      </div>
    </div>
  ));
}

function BarcodeScanner({ onDetect, onClose }) {
  const videoRef = useRef(null);
  const [err, setErr] = useState('');
  const [manual, setManual] = useState('');

  useEffect(() => {
    let controls = null;
    let stopped = false;

    (async () => {
      try {
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        const reader = new BrowserMultiFormatReader();
        const c = await reader.decodeFromConstraints(
          { video: { facingMode: 'environment' } },
          videoRef.current,
          result => {
            if (result && !stopped) {
              stopped = true;
              controls?.stop();
              onDetect(result.getText());
            }
          }
        );
        controls = c;
        if (stopped) c.stop();
      } catch (e) {
        setErr('Kamera nicht verfügbar: ' + (e.message || e));
      }
    })();

    return () => {
      stopped = true;
      controls?.stop();
    };
  }, []);

  return (
    <div
      style={{
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,.75)',
        zIndex: 1000, display: 'flex', alignItems: 'center',
        justifyContent: 'center', padding: 16
      }}
    >
      <div
        className="card"
        style={{ background: '#fff', maxWidth: 420, width: '100%', padding: 16 }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <b>Barcode scannen</b>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={18}/>
          </button>
        </div>

        {err
          ? <p className="notice">{err}</p>
          : (
            <video
              ref={videoRef}
              muted
              playsInline
              style={{ width: '100%', borderRadius: 12, marginTop: 8, background: '#000' }}
            />
          )}

        <p className="muted" style={{ fontSize: 13 }}>
          Halte den Strichcode (EAN) ruhig vor die Kamera, oder gib die Nummer ein:
        </p>

        <form
          style={{ display: 'flex', gap: 8 }}
          onSubmit={e => {
            e.preventDefault();
            if (manual.trim()) onDetect(manual.trim());
          }}
        >
          <input
            inputMode="numeric"
            placeholder="EAN, z. B. 4008400402222"
            value={manual}
            onChange={e => setManual(e.target.value)}
          />
          <button className="secondary">OK</button>
        </form>
      </div>
    </div>
  );
}

/* ---------- App ---------- */

function App() {
  const [tab, setTab] = useState('home');
  const [freezerView, setFreezerView] = useState('stock'); // 'stock' | 'log'
  const [stockView, setStockView] = useState('stock');     // 'stock' | 'log'

const [data, setData] = useState(() => {
  if (supabase) {
    return emptyData();
  }

  return readCache(DEMO_CACHE_KEY, normalize) ?? demoData();
});

  // Quelle der Wahrheit für Änderungen (vermeidet veraltete State-Closures)
  const dataRef = useRef(null);
  if (dataRef.current === null) dataRef.current = data;
  const hidRef = useRef(null);
 const cacheKeyRef = useRef(null);
  const activeUserRef = useRef(null);
  const sessionEpochRef = useRef(0);
  const loadEpochRef = useRef(0);
  const channelRef = useRef(null);
  const cancelLoadSubscriptionRef = useRef(null);
  const readyRef = useRef(false);
  const queueRef = useRef(Promise.resolve());
  const mutationRef = useRef(null);
  const retryFormsRef = useRef(new Map());
  const pendingAdjustmentRef = useRef(null);
  const adjustmentReadRef = useRef(null);
  const pendingPlansRef = useRef(new Set());
  const fileActionRef = useRef(null);
  const fileDraftsRef = useRef(new Map());
  const membershipRequestRef = useRef(0);
  const logoutPendingRef = useRef(false);
  const processingRef = useRef(false);

  const [session, setSession] = useState(null);
  const [household, setHousehold] = useState(null);
  const [cloudReady, setCloudReady] = useState(false);
  const [cloudLoading, setCloudLoading] = useState(false);

  const [authMode, setAuthMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [houseName, setHouseName] = useState('Unser Zuhause');
  const [joinCode, setJoinCode] = useState('');

  const [message, setMessage] = useState('');
  const [mutationBusy, setMutationBusy] = useState(false);
  const [adjustmentPending, setAdjustmentPending] = useState(false);
  const [planBusy, setPlanBusy] = useState(false);
  const [cacheWarning, setCacheWarning] = useState(false);
  const [sessionVersion, setSessionVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');

  const [stockForm, setStockForm] = useState({
    name: '', location: LOC_PANTRY, closed: '1', opened: '0',
    unit: 'Packungen', expiry: '', min: '0', ean: ''
  });

  const [mealForm, setMealForm] = useState({
    name: '', date: today(), portions: '1', portionsS: '0', location: LOC_FREEZER_BIG,
    box: '', category: '', recipeUrl: '', recipeText: ''
  });
  const [mealSort, setMealSort] = useState('age');
  const [mealCat, setMealCat] = useState('');
  const [mealStatus, setMealStatus] = useState('all'); // 'all' | 'in' | 'empty'
  const [showMealForm, setShowMealForm] = useState(false);
  const [mealIngredients, setMealIngredients] = useState([]);
  const [editIngredients, setEditIngredients] = useState([]);
  const [showStockForm, setShowStockForm] = useState(false);
  const [scanned, setScanned] = useState(null); // { ean, name, knownId }
  const [scanQty, setScanQty] = useState('1');
  const [stockCat, setStockCat] = useState('');
  const [cookPicker, setCookPicker] = useState(null);
  const [todayStr, setTodayStr] = useState(today());
  const [pickerDay, setPickerDay] = useState(null);
  const [spendMonth, setSpendMonth] = useState(today().slice(0, 7));
  const [purchaseForm, setPurchaseForm] = useState({
    date: today(), shop: 'Rewe', amount: '', note: ''
  });
  const [openRecipes, setOpenRecipes] = useState({});

  const [offerPrice, setOfferPrice] = useState({}); // key: `${id}|${shop}`
  const [openHistory, setOpenHistory] = useState({});
  const [shoppingName, setShoppingName] = useState('');


  const [catalogForm, setCatalogForm] = useState({
    name: '', size: '', unit: 'g', usual: '', target: '',
    location: LOC_PANTRY, ean: ''
  });

  const [editing, setEditing] = useState(null); // { kind, id }
  const [scanTarget, setScanTarget] = useState(null); // 'stock' | 'catalog'

  // Fotos
  const [mealPhotoFile, setMealPhotoFile] = useState(null);
  const [mealPhotoPreview, setMealPhotoPreview] = useState('');
  const [mealPdfFile, setMealPdfFile] = useState(null);
  const [mealFileKey, setMealFileKey] = useState(0); // leert die Datei-Felder
  const [fileUrls, setFileUrls] = useState({}); // Speicherpfad -> signierte URL
  const [fileTick, setFileTick] = useState(0);
  const [mealBusy, setMealBusy] = useState(false);
  const [editPhotoFile, setEditPhotoFile] = useState(null);
  const [editPhotoRemove, setEditPhotoRemove] = useState(false);
  const [editPdfFile, setEditPdfFile] = useState(null);
  const [editPdfRemove, setEditPdfRemove] = useState(false);

  const userName = session?.user?.email?.split('@')[0] || '';

  /* ----- Zustand + Synchronisierung ----- */

  function commit(next) {
    if (!supabase && !writeCache(DEMO_CACHE_KEY, next)) {
      setCacheWarning(true);
      setMessage('Lokale Speicherung fehlgeschlagen. Bitte erneut versuchen.');
      return false;
    }
    dataRef.current = next;
    setData(next);
    if (!supabase) setCacheWarning(false);
    if (supabase && cacheKeyRef.current) {
      setCacheWarning(!writeCache(cacheKeyRef.current, next));
    }
    return true;
  }

  function isCurrentSession(userId, epoch) {
    return activeUserRef.current === userId && sessionEpochRef.current === epoch;
  }

  function captureScope() {
    return {
      userId: activeUserRef.current,
      hid: hidRef.current,
      epoch: sessionEpochRef.current,
      loadEpoch: loadEpochRef.current
    };
  }

  function isCurrentScope(scope) {
    return !supabase || (
      !!scope.userId && !!scope.hid && readyRef.current &&
      isCurrentSession(scope.userId, scope.epoch) &&
      hidRef.current === scope.hid && loadEpochRef.current === scope.loadEpoch
    );
  }

  function removeRealtimeChannel() {
    cancelLoadSubscriptionRef.current?.();
    cancelLoadSubscriptionRef.current = null;
    const channel = channelRef.current;
    channelRef.current = null;
    if (channel) supabase?.removeChannel(channel);
  }

  function resetHouseholdUi() {
    mutationRef.current = null;
    fileActionRef.current = null;
    retryFormsRef.current = new Map();
    pendingAdjustmentRef.current = null;
    adjustmentReadRef.current = null;
    pendingPlansRef.current = new Set();
    setAdjustmentPending(false);
    fileDraftsRef.current = new Map();
    queueRef.current = Promise.resolve();
    processingRef.current = false;
    setMutationBusy(false);
    setPlanBusy(false);
    setCacheWarning(false);
    setFileUrls({});
    setMealBusy(false);
    setTab('home');
    setSearch('');
    setEditing(null);
    setPickerDay(null);
    setCookPicker(null);
    setScanTarget(null);
    setScanned(null);
    setScanQty('1');
    setStockCat('');
    setMealCat('');
    setFreezerView('stock');
    setStockView('stock');
    setMealSort('age');
    setMealStatus('all');
    setShowStockForm(false);
    setShowMealForm(false);
    setStockForm({ name: '', location: LOC_PANTRY, closed: '1', opened: '0', unit: 'Packungen', expiry: '', min: '0', ean: '' });
    setMealForm({ name: '', date: today(), portions: '1', portionsS: '0', location: LOC_FREEZER_BIG, box: '', category: '', recipeUrl: '', recipeText: '' });
    setMealIngredients([]);
    setEditIngredients([]);
    setMealPhotoFile(null);
    setMealPhotoPreview('');
    setMealPdfFile(null);
    setMealFileKey(k => k + 1);
    setEditPhotoFile(null);
    setEditPdfFile(null);
    setEditPhotoRemove(false);
    setEditPdfRemove(false);
    setCatalogForm({ name: '', size: '', unit: 'g', usual: '', target: '', location: LOC_PANTRY, ean: '' });
    setShoppingName('');
    setOfferPrice({});
    setOpenHistory({});
    setOpenRecipes({});
    setPurchaseForm({ date: today(), shop: 'Rewe', amount: '', note: '' });
    setSpendMonth(today().slice(0, 7));
  }

  function resetSessionState(userId) {
    sessionEpochRef.current += 1;
    loadEpochRef.current += 1;
    membershipRequestRef.current += 1;
    cacheKeyRef.current = null;
    activeUserRef.current = userId;
    hidRef.current = null;
    readyRef.current = false;
    logoutPendingRef.current = false;
    removeRealtimeChannel();
    resetHouseholdUi();
    setSessionVersion(v => v + 1);
    setHousehold(null);
    setCloudReady(false);
    setCloudLoading(false);
    setMessage('');
    setBusy(false);
    setPassword('');
    setEmail('');
    setHouseName('Unser Zuhause');
    setJoinCode('');
    commit(emptyData());
  }

  function formRetry(kind, values) {
    return { kind, signature: JSON.stringify(values) };
  }

  function buildChanges(prev, next, hid) {
    const upserts = [];
    const deletes = [];
    const originals = new Map();
    const now = new Date().toISOString();
    for (const [key, kind] of Object.entries(KINDS)) {
      const before = new Map(prev[key].map(x => [x.id, x]));
      const after = new Set();
      for (const item of next[key]) {
        after.add(item.id);
        if (!before.has(item.id) || JSON.stringify(before.get(item.id)) !== JSON.stringify(item)) {
          originals.set(key + ':' + item.id, JSON.stringify(before.get(item.id)));
          upserts.push({ household_id: hid, id: item.id, kind, data: item, client: CLIENT_ID, updated_at: now });
        }
      }
      for (const id of before.keys()) {
        if (!after.has(id)) {
          originals.set(key + ':' + id, JSON.stringify(before.get(id)));
          deletes.push({ key, id });
        }
      }
    }
    return { upserts, deletes, originals };
  }

  function hasRetryConflict(operation) {
    const currentValue = (key, id) => JSON.stringify(dataRef.current[key].find(x => x.id === id));
    return (!operation.upsertsDone && operation.upserts.some(row => {
      const key = KEY_BY_KIND[row.kind];
      const value = currentValue(key, row.id);
      return value !== operation.originals.get(key + ':' + row.id) && value !== JSON.stringify(row.data);
    })) || operation.deletes.some(({ key, id }) => {
      const value = currentValue(key, id);
      return value !== undefined && value !== operation.originals.get(key + ':' + id);
    });
  }

  // Merge only confirmed records, not a stale full snapshot from before the request.
  function applyConfirmed(upserts, deletes) {
    if (!upserts.length && !deletes.length) return;
    const next = structuredClone(dataRef.current);
    for (const row of upserts) {
      const key = KEY_BY_KIND[row.kind];
      const index = next[key].findIndex(x => x.id === row.id);
      if (index < 0) next[key].push(row.data);
      else next[key][index] = row.data;
    }
    for (const { key, id } of deletes) {
      next[key] = next[key].filter(x => x.id !== id);
    }
    commit(normalize(next));
  }

  // Demo operations remain synchronous. Cloud operations are committed only after acknowledgement.
  // Retain the exact failed form payload in memory for an explicit retry, never auto-replay it.
  function update(mutator, onSuccess, retry, automatic = false) {
    if (!supabase) {
      const next = structuredClone(dataRef.current);
      mutator(next);
      syncAutoShopping(next);
      if (!commit(next)) return false;
      onSuccess?.();
      return true;
    }

    const scope = captureScope();
    if (!isCurrentScope(scope) || logoutPendingRef.current || mutationRef.current || pendingAdjustmentRef.current || (processingRef.current && !automatic)) {
      setMessage('Bitte warten, bis der Haushalt verbunden und der aktuelle Vorgang beendet ist.');
      return Promise.resolve(false);
    }
    const token = Symbol();
    mutationRef.current = token;
    setMutationBusy(true);
    setMessage('');
    const current = () => isCurrentScope(scope) && mutationRef.current === token;
    const release = () => {
      if (mutationRef.current === token) {
        mutationRef.current = null;
        setMutationBusy(false);
      }
    };

    const run = async () => {
      let operation;
      try {
        if (!current()) return false;
        operation = retry ? retryFormsRef.current.get(retry.kind) : null;
        if (operation && operation.signature !== retry.signature) {
          setMessage('Der vorige Speicherversuch ist nicht bestätigt. Bitte mit den ursprünglichen Eingaben erneut versuchen oder den Cloud-Bestand prüfen.');
          return false;
        }
        if (operation && hasRetryConflict(operation)) {
          setMessage('Fehler bei der Synchronisierung: Der Bestand wurde inzwischen geändert. Bitte den Cloud-Bestand prüfen.');
          return false;
        }
        if (!operation) {
          const prev = dataRef.current;
          const next = structuredClone(prev);
          mutator(next);
          syncAutoShopping(next);
          operation = { ...buildChanges(prev, next, scope.hid), signature: retry?.signature, onSuccess, upsertsDone: false };
          if (retry) retryFormsRef.current.set(retry.kind, operation);
        }
        if (!operation.upsertsDone && operation.upserts.length) {
          const { error } = await supabase.from('household_items').upsert(operation.upserts, { onConflict: 'household_id,id' });
          if (!current()) return false;
          if (error) throw error;
          operation.upsertsDone = true;
          applyConfirmed(operation.upserts, []);
        }
        if (operation.deletes.length) {
          if (!current()) return false;
          const { error } = await supabase.from('household_items').delete().eq('household_id', scope.hid).in('id', operation.deletes.map(x => x.id));
          if (!current()) return false;
          if (error) throw error;
          applyConfirmed([], operation.deletes);
        }
        if (retry) retryFormsRef.current.delete(retry.kind);
      } catch (error) {
        if (current()) {
          const detail = operation?.upsertsDone ? ' Ein Teil wurde bereits gespeichert.' : '';
          setMessage('Fehler bei der Synchronisierung: ' + (error.message || error) + detail + ' Bitte erneut versuchen.');
        }
        return false;
      } finally {
        release();
      }
      if (!isCurrentScope(scope)) return false;
      // Do not turn a confirmed database write into a failed write if a UI callback fails.
      try {
        setMessage('Änderungen gespeichert.');
        operation.onSuccess?.();
      } catch {
        setMessage('Änderungen gespeichert. Bitte die Ansicht aktualisieren.');
      }
      return true;
    };
    queueRef.current = queueRef.current.then(run);
    return queueRef.current;
  }

  // Use one operation ID for an explicit retry. Never fall back to an absolute quantity write.
  function adjustInventory(id, quantity, delta, onSuccess) {
    return startInventoryOperation(hid => createInventoryAdjustment(hid, id, quantity, delta), onSuccess);
  }

  function runInventoryWorkflow(action, payload, onSuccess) {
    return startInventoryOperation(hid => createInventoryWorkflow(hid, action, payload), onSuccess);
  }

  function startInventoryOperation(createOperation, onSuccess) {
    if (pendingAdjustmentRef.current) return false;
    const scope = captureScope();
    if (!isCurrentScope(scope) || mutationRef.current || fileActionRef.current || processingRef.current || logoutPendingRef.current) {
      setMessage('Bitte warten, bis der aktuelle Vorgang beendet ist.');
      return false;
    }
    const operation = { ...createOperation(scope.hid), scope, onSuccess };
    pendingAdjustmentRef.current = operation;
    setAdjustmentPending(true);
    return retryInventoryAdjustment();
  }

  function retryInventoryAdjustment() {
    const operation = pendingAdjustmentRef.current;
    if (!operation || !isCurrentScope(operation.scope) || mutationRef.current || fileActionRef.current || processingRef.current || logoutPendingRef.current) return false;
    const token = Symbol();
    mutationRef.current = token;
    setMutationBusy(true);
    setMessage('');
    const current = () => isCurrentScope(operation.scope) && mutationRef.current === token && pendingAdjustmentRef.current === operation;
    const clearPending = () => {
      pendingAdjustmentRef.current = null;
      setAdjustmentPending(false);
    };
    const run = async () => {
      try {
        if (!current()) return false;
        if (operation.workflow) await confirmInventoryWorkflow(supabase, operation);
        else await confirmInventoryAdjustment(supabase, operation);
        if (!current()) return false;

        // The receipt can be historical after a retry. Always read current records.
        // If a matching realtime event arrives during the read, repeat the read.
        let snapshot;
        const ids = operation.workflow ? new Set(workflowRecords(operation).keys()) :
          new Set([operation.request.p_item_id, 'op:' + operation.request.p_operation_id]);
        for (let attempt = 0; attempt < 3; attempt++) {
          const observed = { ids, changed: false };
          adjustmentReadRef.current = observed;
          try {
            snapshot = operation.workflow ? await readInventoryWorkflow(supabase, operation) :
              await readInventoryAdjustment(supabase, operation);
          } finally {
            if (adjustmentReadRef.current === observed) adjustmentReadRef.current = null;
          }
          if (!current()) return false;
          if (!observed.changed) break;
          snapshot = null;
        }
        if (!snapshot) throw new Error('Bestand wurde gleichzeitig geändert.');
        applyConfirmed(snapshot.rows, snapshot.missing.map(([id, kind]) => ({ id, key: KEY_BY_KIND[kind] })));

        // Shopping recalculation remains separate from the atomic inventory transaction.
        // A retry after a shopping error does not send another inventory adjustment.
        if (operation.workflow || ['closed', 'opened'].includes(operation.request.p_quantity)) {
          const prev = dataRef.current;
          const next = structuredClone(prev);
          syncAutoShopping(next);
          const changes = buildChanges(prev, next, operation.scope.hid);
          const upserts = changes.upserts.filter(row => row.kind === 'shopping');
          const deletes = changes.deletes.filter(row => row.key === 'shopping');
          if (upserts.length) {
            const { error } = await supabase.from('household_items').upsert(upserts, { onConflict: 'household_id,id' });
            if (!current()) return false;
            if (error) throw error;
            applyConfirmed(upserts, []);
          }
          if (deletes.length) {
            const { error } = await supabase.from('household_items').delete().eq('household_id', operation.scope.hid).in('id', deletes.map(row => row.id));
            if (!current()) return false;
            if (error) throw error;
            applyConfirmed([], deletes);
          }
        }
        if (!current()) return false;
        clearPending();
      } catch (error) {
        if (current()) {
          if (!operation.confirmed && isRejectedAdjustment(error)) {
            clearPending();
            setMessage('Bestandsänderung abgelehnt: ' + (error.message || error));
          } else {
            setMessage((operation.confirmed ? 'Bestandsänderung gespeichert, Abgleich fehlgeschlagen: ' : 'Bestandsänderung nicht bestätigt: ') + (error.message || error) + ' Bitte erneut versuchen.');
          }
        }
        return false;
      } finally {
        if (mutationRef.current === token) {
          mutationRef.current = null;
          setMutationBusy(false);
        }
      }
      if (!isCurrentScope(operation.scope)) return false;
      try {
        setMessage('Änderungen gespeichert.');
        operation.onSuccess?.(operation.receipt);
      } catch {
        setMessage('Änderungen gespeichert. Bitte die Ansicht aktualisieren.');
      }
      return true;
    };
    queueRef.current = queueRef.current.then(run);
    return queueRef.current;
  }

  function applyRemote(row) {
    if (!row || row.client === CLIENT_ID) return;
    const key = KEY_BY_KIND[row.kind];
    if (!key || !row.data) return;
    if (adjustmentReadRef.current?.ids.has(row.id)) adjustmentReadRef.current.changed = true;

    const next = structuredClone(dataRef.current);
    const i = next[key].findIndex(x => x.id === row.id);
    if (i >= 0) next[key][i] = row.data;
    else next[key].push(row.data);
    commit(normalize(next));
  }

  function applyRemoteDelete(old) {
    if (!old?.id) return;
    if (old.household_id && old.household_id !== hidRef.current) return;
    if (adjustmentReadRef.current?.ids.has(old.id)) adjustmentReadRef.current.changed = true;

    const next = structuredClone(dataRef.current);
    let changed = false;
    for (const key of Object.keys(KINDS)) {
      const list = next[key].filter(x => x.id !== old.id);
      if (list.length !== next[key].length) {
        next[key] = list;
        changed = true;
      }
    }
    if (changed) commit(next);
  }

  // Bewegung protokollieren (innerhalb von update())
  const logMove = (d, item, type, qty, note = '', scope = 'freezer') => {
    if (!qty) return;
    const ts = new Date().toISOString();
    const day = localDay(ts);

    // Gleicher Tag + gleiches Produkt + gleiche Richtung -> Menge aufsummieren
    const ex = !supabase && d.freezerLog.find(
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
    if (!supabase) {
      let n = 0;
      d.freezerLog = d.freezerLog.filter(x => x.scope !== scope || ++n <= 500);
    }
  };

  /* ----- Effekte ----- */

  // Persist initial demonstration data only.
  useEffect(() => {
    if (!supabase) setCacheWarning(!writeCache(DEMO_CACHE_KEY, dataRef.current));
  }, []);

  // Vorschau des gewählten Fotos
  useEffect(() => {
    if (!mealPhotoFile) {
      setMealPhotoPreview('');
      return;
    }
    const preview = window.URL.createObjectURL(mealPhotoFile);
    setMealPhotoPreview(preview);
    return () => window.URL.revokeObjectURL(preview);
  }, [mealPhotoFile]);

  // Track the active authenticated identity.
  useEffect(() => {
    if (!supabase) return;

    let active = true;
    let authEventReceived = false;

    function applySession(nextSession) {
      if (!active) return;

      const userId = nextSession?.user?.id ?? null;

      if (activeUserRef.current !== userId) {
        resetSessionState(userId);
      }

      setSession(nextSession);
    }

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!authEventReceived) {
        applySession(session);
      }
    });

    const { data: sub } = supabase.auth.onAuthStateChange(
      (_event, nextSession) => {
        authEventReceived = true;
        applySession(nextSession);
      }
    );

    return () => {
      active = false;
      sessionEpochRef.current += 1;
      loadEpochRef.current += 1;

      cacheKeyRef.current = null;
      activeUserRef.current = null;
      hidRef.current = null;
      readyRef.current = false;

      removeRealtimeChannel();

      sub.subscription.unsubscribe();
    };
  }, []);

  // Load household membership for the active user.
  useEffect(() => {
    if (!supabase || !session) return;

    const userId = session.user.id;
    const epoch = sessionEpochRef.current;
    const request = ++membershipRequestRef.current;
    let active = true;

    (async () => {
      try {
        const { data: mem, error } = await supabase
          .from('household_members')
          .select('household_id, households(id,name,join_code)')
          .eq('user_id', userId)
          .limit(1)
          .maybeSingle();

        if (!active || !isCurrentSession(userId, epoch) || request !== membershipRequestRef.current) {
          return;
        }

        if (error) {
          setMessage(error.message);
          return;
        }

        if (mem?.households && mem.household_id === mem.households.id) {
          setHousehold(mem.households);
          await loadCloud(mem.household_id, userId);
        }
      } catch (error) {
        if (active && isCurrentSession(userId, epoch) && request === membershipRequestRef.current) {
          setMessage('Fehler beim Laden: ' + (error.message || error));
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [session?.user?.id, sessionVersion]);

  // Request signed URLs only for the verified active household.
  useEffect(() => {
    if (!supabase || !household || !cloudReady) return;
    const scope = captureScope();
    if (!isCurrentScope(scope) || household.id !== scope.hid) return;
    const missing = [...new Set(data.freezerMeals
      .flatMap(m => [m.photoPath, m.pdfPath])
      .filter(p => p && p.startsWith(scope.hid + '/') && !fileUrls[p]))];
    if (!missing.length) return;
    let active = true;
    (async () => {
      try {
        const { data: res, error } = await supabase.storage.from(BUCKET).createSignedUrls(missing, 3600);
        if (error || !active || !isCurrentScope(scope)) return;
        setFileUrls(prev => ({ ...prev, ...Object.fromEntries((res || []).filter(r => r.signedUrl && missing.includes(r.path)).map(r => [r.path, r.signedUrl])) }));
      } catch {
        // Missing previews must not affect inventory data.
      }
    })();
    return () => { active = false; };
  }, [data.freezerMeals, household, cloudReady, fileTick]);

  // Signierte URLs laufen nach 1 h ab -> alle 50 Minuten erneuern
  useEffect(() => {
    const t = setInterval(() => {
      setFileUrls({});
      setFileTick(x => x + 1);
    }, 50 * 60 * 1000);
    return () => clearInterval(t);
  }, []);

  // Tageswechsel erkennen + geplante Gerichte nach Mitternacht abbuchen
  useEffect(() => {
    const tick = () => {
      setTodayStr(today());
      processPlans();
    };
    const t = setInterval(tick, 30000);
    const onVis = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  useEffect(() => {
    processPlans();
  }, [cloudReady, todayStr]);

  /* ----- Cloud ----- */

  async function loadCloud(hid, userId) {
    if (!hid || !userId || activeUserRef.current !== userId) return;
    const epoch = sessionEpochRef.current;
    const loadEpoch = ++loadEpochRef.current;
    const isCurrentLoad = () => isCurrentSession(userId, epoch) && loadEpochRef.current === loadEpoch && hidRef.current === hid;
    cacheKeyRef.current = null;
    hidRef.current = hid;
    readyRef.current = false;
    removeRealtimeChannel();
    resetHouseholdUi();
    setCloudReady(false);
    setCloudLoading(true);
    setMessage('');
    const key = getHouseholdCacheKey(userId, hid);
    // Read-only fallback: never upload a cached snapshot or infer legacy ownership.
    const cached = readCache(key, normalize);
    commit(cached ?? emptyData());

    let revision = 0;
    let connected = false;
    try {
      const channel = supabase
        .channel('items-' + hid)
        .on('postgres_changes', {
          event: '*', schema: 'public', table: 'household_items', filter: `household_id=eq.${hid}`
        }, p => {
          if (!isCurrentLoad() || p.eventType === 'DELETE' || p.new?.household_id !== hid) return;
          if (!readyRef.current) {
            // Never replay potentially older payloads over a newer page snapshot.
            revision += 1;
          } else applyRemote(p.new);
        })
        .on('postgres_changes', {
          event: 'DELETE', schema: 'public', table: 'household_items'
        }, p => {
          if (!isCurrentLoad() || p.old?.household_id !== hid) return;
          if (!readyRef.current) revision += 1;
          else applyRemoteDelete(p.old);
        });
      channelRef.current = channel;
      const subscription = waitForCloudSubscription(channel, status => {
        if (!isCurrentLoad() || channelRef.current !== channel) return;
        if (status === 'SUBSCRIBED') {
          if (!connected) revision += 1;
          connected = true;
        } else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) {
          connected = false;
          revision += 1;
        }
      });
      cancelLoadSubscriptionRef.current = subscription.cancel;
      await subscription.ready;
      if (!isCurrentLoad()) return;

      // A change during pagination invalidates the entire scan. Re-read from the
      // start rather than merging stale pages or guessing the order of events.
      for (let attempt = 0; attempt < 3; attempt++) {
        if (!connected) throw new Error('Realtime-Verbindung unterbrochen.');
        const initialRevision = revision;
        const rows = await loadHouseholdPages(supabase, hid, { isCurrent: () => isCurrentLoad() && connected });
        if (!isCurrentLoad()) return;
        if (!rows || !connected) throw new Error('Realtime-Verbindung unterbrochen.');
        if (revision !== initialRevision) continue;
        if (!rows.length && cached && Object.keys(KINDS).some(kind => kind !== 'categories' && cached[kind].length > 0)) {
          throw new Error('Der Cloud-Bestand ist unerwartet leer. Lokale Daten bleiben erhalten. Bitte Verbindung und Haushalt prüfen.');
        }

        let next;
        if (rows.length) {
          next = fromRows(rows);
        } else {
          // Only a successful, complete, unchanged empty scan may initialize or migrate.
          const { data: old, error: oldError } = await supabase.from('household_data')
            .select('data').eq('household_id', hid).maybeSingle();
          if (!isCurrentLoad()) return;
          if (oldError) throw oldError;
          if (!connected) throw new Error('Realtime-Verbindung unterbrochen.');
          if (revision !== initialRevision) continue;
          const od = old?.data && Object.keys(old.data).length ? old.data : null;
          next = od?.migrated ? normalize({}) : od ? normalize(od) : emptyData();
          const initialRows = toRows(next, hid);
          if (initialRows.length) {
            // A concurrent initialization must never overwrite already existing records.
            const { error: insError } = await supabase.from('household_items')
              .upsert(initialRows, { onConflict: 'household_id,id', ignoreDuplicates: true });
            if (!isCurrentLoad()) return;
            if (insError) throw new Error('Fehler bei der Datenübernahme: ' + insError.message);
          }
          if (!connected) throw new Error('Realtime-Verbindung unterbrochen.');
          const { error: legacyError } = await supabase.from('household_data')
            .upsert({ household_id: hid, data: { ...(od || {}), migrated: true } });
          if (!isCurrentLoad()) return;
          if (legacyError) throw legacyError;
          // Re-read after initial writes instead of assuming every insert won its race.
          continue;
        }

        if (!next.categories.length) {
          const { error: catError } = await supabase.from('household_items')
            .upsert(defaultCategories().map(c => ({ household_id: hid, id: c.id, kind: 'cat', data: c, client: CLIENT_ID })),
              { onConflict: 'household_id,id', ignoreDuplicates: true });
          if (!isCurrentLoad()) return;
          if (catError) throw new Error('Fehler beim Anlegen der Kategorien: ' + catError.message);
          continue;
        }
        if (!connected) throw new Error('Realtime-Verbindung unterbrochen.');
        if (revision !== initialRevision) continue;
        cacheKeyRef.current = key;
        commit(next);
        readyRef.current = true;
        setCloudReady(true);
        return;
      }
      throw new Error('Der Cloud-Bestand wurde während des Ladens geändert. Bitte erneut laden.');
    } catch (error) {
      if (!isCurrentLoad()) return;
      removeRealtimeChannel();
      readyRef.current = false;
      setCloudReady(false);
      setMessage('Fehler beim Laden: ' + (error.message || error));
    } finally {
      if (isCurrentLoad()) setCloudLoading(false);
    }
  }

  // Anmeldung und Registrierung
  async function auth() {
    const epoch = sessionEpochRef.current;
    setBusy(true);
    setMessage('');

    const fn = authMode === 'signup'
      ? supabase.auth.signUp({ email, password })
      : supabase.auth.signInWithPassword({ email, password });

    const { error } = await fn;

    if (sessionEpochRef.current !== epoch) return;
    setBusy(false);

    setMessage(
      error
        ? error.message
        : 'Konto verarbeitet. Bei einer Registrierung bitte das E-Mail-Postfach prüfen, falls Supabase eine Bestätigung verlangt.'
    );
  }

  async function enterHousehold(fnName, args) {
    const userId = session?.user?.id;
    const epoch = sessionEpochRef.current;
    if (!userId || !isCurrentSession(userId, epoch) || mutationRef.current || fileActionRef.current || logoutPendingRef.current) return;
    const request = ++membershipRequestRef.current;
    const current = () => isCurrentSession(userId, epoch) && request === membershipRequestRef.current;
    setBusy(true);
    try {
      const { data: hid, error } = await supabase.rpc(fnName, args);
      if (!current()) return;
      if (error) throw error;
      const { data: h, error: homeError } = await supabase.from('households').select('*').eq('id', hid).single();
      if (!current()) return;
      if (homeError) throw homeError;
      if (!h || h.id !== hid) throw new Error('Ungültiger Haushalt.');
      setHousehold(h);
      await loadCloud(hid, userId);
    } catch (error) {
      if (current()) setMessage(error.message || String(error));
    } finally {
      if (current()) setBusy(false);
    }
  }

  const createHome = () =>
    enterHousehold('create_household', { household_name: houseName });

  const joinHome = () =>
    enterHousehold('join_household', { invite_code: joinCode.trim().toUpperCase() });

  async function logout() {
    if (logoutPendingRef.current) return;
    if (fileActionRef.current || processingRef.current) {
      setMessage('Bitte warten, bis der aktuelle Vorgang beendet ist.');
      return;
    }
    const userId = activeUserRef.current;
    const epoch = sessionEpochRef.current;
    const token = Symbol();
    logoutPendingRef.current = token;
    setBusy(true);
    try {
      let pending;
      do {
        pending = queueRef.current;
        await pending;
        if (!isCurrentSession(userId, epoch)) return;
      } while (pending !== queueRef.current);
      const hasDrafts = pendingAdjustmentRef.current || retryFormsRef.current.size || fileDraftsRef.current.size ||
        stockForm.name.trim() || mealForm.name.trim() || catalogForm.name.trim() ||
        shoppingName.trim() || purchaseForm.amount.trim() || purchaseForm.note.trim() || editing || cookPicker || pickerDay;
      if (hasDrafts && !confirm('Nicht bestätigte Eingaben gehen beim Abmelden verloren. Trotzdem abmelden?')) return;
      const { error } = await supabase.auth.signOut();
      if (!isCurrentSession(userId, epoch)) return;
      if (error) throw error;
      resetSessionState(null);
      setSession(null);
    } catch (error) {
      if (isCurrentSession(userId, epoch)) setMessage(error.message || String(error));
    } finally {
      if (logoutPendingRef.current === token) {
        logoutPendingRef.current = false;
        setBusy(false);
      }
    }
  }

  function resetDemo() {
  if (confirm('Ausgangsdaten wiederherstellen? Lokale Änderungen gehen verloren.')) {
    commit(demoData());
  }
}

  /* ----- Dateien (Rezeptfoto / PDF) ----- */

  function assertUpload(file, kind) {
    if (!supabase || !household) {
      throw new Error('Für Fotos und PDFs muss ein Haushalt verbunden sein.');
    }
    const pe = fileError(file, kind);
    if (pe) throw new Error(pe);
  }

  function beginFileAction() {
    const scope = captureScope();
    if (!isCurrentScope(scope) || fileActionRef.current || mutationRef.current || pendingAdjustmentRef.current || logoutPendingRef.current || processingRef.current) return null;
    const action = { scope };
    fileActionRef.current = action;
    setMealBusy(true);
    setMessage('');
    return action;
  }

  function currentFileAction(action) {
    return fileActionRef.current === action && isCurrentScope(action.scope);
  }

  function finishFileAction(action) {
    if (fileActionRef.current === action) {
      fileActionRef.current = null;
      setMealBusy(false);
    }
  }

  function getFileDraft(kind, values, photo, pdf, id) {
    const signature = JSON.stringify(values);
    let draft = fileDraftsRef.current.get(kind);
    if (draft && (draft.signature !== signature || draft.photo !== photo || draft.pdf !== pdf)) {
      if (retryFormsRef.current.has(kind)) {
        throw new Error('Bitte die ursprünglichen Eingaben erneut speichern oder den Cloud-Bestand prüfen.');
      }
      // Validation or upload failed before any record write. Allow corrected inputs.
      draft = null;
    }
    if (!draft) {
      draft = { id: id || crypto.randomUUID(), signature, photo, pdf };
      fileDraftsRef.current.set(kind, draft);
    }
    return draft;
  }

  async function uploadFile(file, id, action) {
    if (!currentFileAction(action)) throw new Error('Session changed.');
    const ext = file.type === 'application/pdf' ? 'pdf' : file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const path = action.scope.hid + '/recipes/' + id + '-' + crypto.randomUUID() + '.' + ext;
    const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false });
    if (!currentFileAction(action)) throw new Error('Session changed.');
    if (error) throw error;
    return path;
  }

  async function prepareFiles(draft, action, originalPhoto = '', originalPdf = '') {
    if (draft.photo && draft.photoPath === undefined) {
      assertUpload(draft.photo, 'image');
      draft.photoPath = await uploadFile(draft.photo, draft.id, action);
    }
    if (!currentFileAction(action)) return null;
    if (draft.pdf && draft.pdfPath === undefined) {
      assertUpload(draft.pdf, 'pdf');
      draft.pdfPath = await uploadFile(draft.pdf, draft.id, action);
    }
    if (!currentFileAction(action)) return null;
    return { photoPath: draft.photoPath ?? originalPhoto, pdfPath: draft.pdfPath ?? originalPdf };
  }

  /* ----- Barcode ----- */

  async function handleScan(ean) {
    const scope = captureScope();
    if (!isCurrentScope(scope)) return;
    const target = scanTarget;
    setScanTarget(null);
    setMessage('Suche Produkt zu ' + ean + '…');

    const known = dataRef.current.stock.find(s => s.ean === ean);

    if (target === 'stock') {
      const catName = stockCat || dataRef.current.categories[0]?.name || LOC_PANTRY;
      const info = known ? null : await lookupEan(ean);
      if (!isCurrentScope(scope)) return;
      const name = known?.name || info?.name || '';

      if (name) {
        setScanned({ ean, name, knownId: known?.id || null });
        setScanQty('1');
        setShowStockForm(false);
        setMessage(
          known
            ? `„${name}“ ist schon im Vorrat – es werden Packungen ergänzt.`
            : `Produkt erkannt: ${name}`
        );
      } else {
        // Lesen/Erkennen fehlgeschlagen -> Formular zum manuellen Eintragen öffnen
        setScanned(null);
        setStockForm(f => ({ ...f, name: '', ean, location: catName }));
        setShowStockForm(true);
        setMessage(`Barcode ${ean} nicht gefunden. Bitte die Angaben manuell eintragen.`);
      }
      return;
    }

    const info = await lookupEan(ean);
    if (!isCurrentScope(scope)) return;
    setCatalogForm(f => ({
      ...f,
      name: info?.name || f.name,
      size: info?.size ? String(info.size) : f.size,
      unit: info?.unit || f.unit,
      ean
    }));
    setMessage(
      info
        ? 'Produkt erkannt – bitte Angaben prüfen.'
        : `Barcode ${ean} nicht gefunden. Bitte den Namen manuell eintragen.`
    );
  }

  /* ----- Aktionen: Vorrat ----- */

  const addStock = e => {
    e.preventDefault();

    if (!stockForm.name.trim()) return;

    const stock = {
      ...defaultStock(stockForm.name.trim(), stockForm.location),
      closed: Math.max(0, +stockForm.closed || 0), opened: Math.max(0, +stockForm.opened || 0),
      unit: stockForm.unit, expiry: stockForm.expiry, min: Math.max(0, +stockForm.min || 0), ean: stockForm.ean
    };
    const onSaved = () => {
      setStockForm({ ...stockForm, name: '', closed: '1', opened: '0', expiry: '', min: '0', ean: '' });
      setShowStockForm(false);
      setScanned(null);
      setMessage('Produkt erfolgreich gespeichert.');
    };
    if (supabase) return runInventoryWorkflow('create_stock', { stock }, onSaved);
    update(d => {
      d.stock.push(stock);
      logMove(d, stock, 'in', stock.closed + stock.opened, 'Neues Produkt', 'stock');
    }, onSaved, formRetry('add-stock', stockForm));
  };

  // Gescanntes Produkt speichern (neu oder zu vorhandenem Produkt addieren)
  const saveScanned = () => {
    if (!scanned) return;
    const n = Math.max(1, Math.round(num(scanQty)) || 1);
    const loc = stockCat || dataRef.current.categories[0]?.name || LOC_PANTRY;
    if (supabase && scanned.knownId) {
      return adjustInventory(scanned.knownId, 'closed', n, () => {
        setMessage(`„${scanned.name}“ wurde im Vorrat gespeichert.`);
        setScanned(null);
      });
    }

    if (supabase) {
      const stock = { ...defaultStock(scanned.name, loc), closed: n, ean: scanned.ean };
      return runInventoryWorkflow('create_stock', { stock }, () => {
        setMessage(`„${scanned.name}“ wurde im Vorrat gespeichert.`);
        setScanned(null);
      });
    }
    update(d => {
      if (scanned.knownId) {
        const st = d.stock.find(x => x.id === scanned.knownId);
        if (st) {
          st.closed += n;
          logMove(d, st, 'in', n, 'Gescannt', 'stock');
        }
      } else {
        const st = { ...defaultStock(scanned.name, loc), closed: n, ean: scanned.ean };
        d.stock.push(st);
        logMove(d, st, 'in', n, 'Neues Produkt (Barcode)', 'stock');
      }
    }, () => {
      setMessage(`„${scanned.name}“ wurde im Vorrat gespeichert.`);
      setScanned(null);
    }, formRetry('scan-stock', [scanned, scanQty, loc]));
  };

  /* ----- Kategorien ----- */

  const addCategory = () => {
    const name = (prompt('Name der neuen Kategorie (z. B. Schrank 3, Keller):') || '').trim();
    if (!name) return;
    if (dataRef.current.categories.some(c => normName(c.name) === normName(name))) {
      setMessage('Diese Kategorie gibt es schon.');
      return;
    }
    update(d => d.categories.push({ id: crypto.randomUUID(), name }));
  };

  const deleteCategory = c => {
    if (dataRef.current.stock.some(s => s.location === c.name)) {
      setMessage(`„${c.name}“ enthält noch Produkte. Verschiebe sie zuerst (Bearbeiten).`);
      return;
    }
    if (!confirm(`Kategorie „${c.name}“ löschen?`)) return;
    update(d => {
      d.categories = d.categories.filter(x => x.id !== c.id);
    });
  };

  const startEdit = (kind, id) => {
    const key = kind === 'stock' ? 'stock' : kind === 'meal' ? 'freezerMeals' : null;
    const original = key && dataRef.current[key].find(x => x.id === id);
    setEditing({ kind, id, original: original ? structuredClone(original) : null });
    if (kind === 'meal') {
      const m = dataRef.current.freezerMeals.find(x => x.id === id);
      setEditIngredients((m?.ingredients || []).map(i => ({ ...i })));
    }
    setEditPhotoFile(null);
    setEditPhotoRemove(false);
    setEditPdfFile(null);
    setEditPdfRemove(false);
  };
  const cancelEdit = () => setEditing(null);

  const saveStock = (id, f) => {
    if (supabase) {
      const original = editing?.original;
      if (!original || original.id !== id) return false;
      return runInventoryWorkflow('edit_inventory_item', inventoryEditPayload('stock', original, {
        name: f.name.trim() || original.name, location: f.location,
        closed: Math.round(num(f.closed)), opened: Math.round(num(f.opened)), unit: f.unit,
        expiry: f.expiry, min: Math.round(num(f.min)), notes: f.notes
      }), () => setEditing(null));
    }
    update(d => {
      const s = d.stock.find(x => x.id === id);
      if (!s) return;
      const before = s.closed + s.opened;

      s.name = f.name.trim() || s.name;
      s.location = f.location;
      s.closed = Math.round(num(f.closed));
      s.opened = Math.round(num(f.opened));
      s.unit = f.unit;
      s.expiry = f.expiry;
      s.min = Math.round(num(f.min));
      s.notes = f.notes;

      const diff = s.closed + s.opened - before;
      if (diff !== 0) {
        logMove(d, s, diff > 0 ? 'in' : 'out', Math.abs(diff), 'Korrektur', 'stock');
      }
    }, () => setEditing(null), formRetry('edit-stock-' + id, f));
  };

  const consumeStock = (id, which) =>
    supabase ? adjustInventory(id, which, -1) : update(d => {
      const a = d.stock.find(s => s.id === id);
      if (a && a[which] > 0) {
        a[which]--;
        logMove(
          d, a, 'out', 1,
          which === 'opened' ? 'geöffnete Packung' : 'geschlossene Packung',
          'stock'
        );
      }
    });

  const deleteStock = x => {
    if (!confirm(`„${x.name}“ wirklich löschen?`)) return;
    // Retain stored attachments until a separate verified cleanup.
    if (supabase) return runInventoryWorkflow('delete_inventory_item', inventoryEditPayload('stock', x));
    update(d => {
      const s = d.stock.find(i => i.id === x.id);
      if (s && s.closed + s.opened > 0) {
        logMove(d, s, 'out', s.closed + s.opened, 'Produkt gelöscht', 'stock');
      }
      d.stock = d.stock.filter(i => i.id !== x.id);
    });
  };

  /* ----- Aktionen: Gefrierschrank ----- */

  const normUrl = u => {
    const t = (u || '').trim();
    return t && !/^https?:\/\//i.test(t) ? 'https://' + t : t;
  };

  const addMeal = async e => {
    e.preventDefault();
    if (!mealForm.name.trim()) return;
    const action = beginFileAction();
    if (!action) return;
    try {
      const draft = getFileDraft('add-meal', [mealForm, mealIngredients], mealPhotoFile, mealPdfFile);
      const id = draft.id;
      const files = mealPhotoFile || mealPdfFile ? await prepareFiles(draft, action) : { photoPath: '', pdfPath: '' };
      if (!files || !currentFileAction(action)) return;
      const { photoPath, pdfPath } = files;
      const nM = Math.max(0, Math.round(+mealForm.portions || 0));
      const nS = Math.max(0, Math.round(+mealForm.portionsS || 0));

      const meal = {
        id,
        name: mealForm.name.trim(),
        date: mealForm.date,
        portions: nM + nS,
        small: nS,
        location: mealForm.location,
        box: mealForm.box,
        category: mealForm.category,
        photoPath,
        pdfPath,
        ingredients: cleanIngs(mealIngredients),
        recipeUrl: normUrl(mealForm.recipeUrl),
        recipeText: mealForm.recipeText
      };

      const onSaved = result => {
        fileDraftsRef.current.delete('add-meal');
        setMealForm({
          ...mealForm,
          name: '', portions: '1', portionsS: '0', box: '', recipeUrl: '', recipeText: ''
        });
        setMealPhotoFile(null);
        setMealPdfFile(null);
        setMealFileKey(k => k + 1);
        setMealIngredients([]);
        setShowMealForm(false);
        offerMissing(result);
      };
      if (supabase) {
        finishFileAction(action);
        return await runInventoryWorkflow('create_cooked_meal', { meal }, onSaved);
      }
      let res = { used: [], missing: [] };
      update(d => {
        d.freezerMeals.push(meal);
        logMove(
          d, meal, 'in', meal.portions,
          nS > 0 ? `Neues Gericht (${nM}× M, ${nS}× S)` : 'Neues Gericht',
          'freezer'
        );
        res = consumeIngredients(d, meal, 'Gekocht: ' + meal.name);
      }, () => onSaved(res), formRetry('add-meal', [mealForm, mealIngredients, id, photoPath, pdfPath]));
    } catch (error) {
      if (currentFileAction(action)) setMessage('Fehler beim Speichern: ' + (error.message || error));
    } finally {
      finishFileAction(action);
    }
  };

  const saveMeal = async (id, f) => {
    const cur = dataRef.current.freezerMeals.find(x => x.id === id);
    if (!cur) return;
    const action = beginFileAction();
    if (!action) return;
    const kind = 'edit-meal-' + id;
    try {
      const draft = getFileDraft(kind, [f, editIngredients, editPhotoRemove, editPdfRemove], editPhotoFile, editPdfFile, id);
      const originalPhoto = editPhotoRemove ? '' : cur.photoPath || '';
      const originalPdf = editPdfRemove ? '' : cur.pdfPath || '';
      const files = editPhotoFile || editPdfFile ? await prepareFiles(draft, action, originalPhoto, originalPdf) : { photoPath: originalPhoto, pdfPath: originalPdf };
      if (!files || !currentFileAction(action)) return;
      const { photoPath, pdfPath } = files;
      if (supabase) {
        const original = editing?.original;
        if (!original || original.id !== id) return false;
        const nM = Math.round(num(f.portionsM));
        const nS = Math.round(num(f.portionsS));
        const payload = inventoryEditPayload('meal', original, {
          name: f.name.trim() || original.name, date: f.date || original.date,
          portions: nM + nS, small: nS, location: f.location, box: f.box, category: f.category,
          recipeUrl: normUrl(f.recipeUrl), recipeText: f.recipeText,
          photoPath: editPhotoFile || editPhotoRemove ? photoPath : original.photoPath || '',
          pdfPath: editPdfFile || editPdfRemove ? pdfPath : original.pdfPath || '',
          ingredients: cleanIngs(editIngredients)
        });
        finishFileAction(action);
        return await runInventoryWorkflow('edit_inventory_item', payload, () => {
          fileDraftsRef.current.delete(kind);
          setEditing(null);
        });
      }
      const saved = update(d => {
        const m = d.freezerMeals.find(x => x.id === id);
        if (!m) return;
        const before = m.portions;

        m.name = f.name.trim() || m.name;
        m.date = f.date || m.date;
        const nM = Math.round(num(f.portionsM));
        const nS = Math.round(num(f.portionsS));
        m.portions = nM + nS;
        m.small = nS;
        m.location = f.location;
        m.box = f.box;
        m.category = f.category;
        m.recipeUrl = normUrl(f.recipeUrl);
        m.recipeText = f.recipeText;
        m.photoPath = photoPath;
        m.pdfPath = pdfPath;
        m.ingredients = cleanIngs(editIngredients);

        const diff = m.portions - before;
        if (diff !== 0) {
          logMove(d, m, diff > 0 ? 'in' : 'out', Math.abs(diff), 'Korrektur', 'freezer');
        }
      }, () => {
        fileDraftsRef.current.delete(kind);
        setEditing(null);
      }, formRetry(kind, [f, editIngredients, photoPath, pdfPath]));
      if (supabase) await saved;
    } catch (error) {
      if (currentFileAction(action)) setMessage('Fehler beim Speichern: ' + (error.message || error));
    } finally {
      finishFileAction(action);
    }
  };

  /* ----- Aktionen: Angebote ----- */

  const addCatalog = e => {
    e.preventDefault();

    if (!catalogForm.name.trim() || !(+catalogForm.usual > 0)) return;

    update(d => d.catalog.push({
      id: crypto.randomUUID(),
      name: catalogForm.name.trim(),
      packSize: +catalogForm.size || 1,
      unit: catalogForm.unit,
      usualPrice: +catalogForm.usual,
      bestPrice: +catalogForm.usual,
      targetPrice: +catalogForm.target || +catalogForm.usual * 0.8,
      bought8Weeks: 0,
      defaultLocation: catalogForm.location,
      priceHistory: [],
      ean: catalogForm.ean
    }), () => {
      setCatalogForm({
      ...catalogForm,
        name: '', size: '', usual: '', target: '', ean: ''
      });
    }, formRetry('add-catalog', catalogForm));
  };

  const saveCatalog = (id, f) => {
    update(d => {
      const c = d.catalog.find(x => x.id === id);
      if (!c) return;
      c.name = f.name.trim() || c.name;
      c.packSize = num(f.packSize) || 1;
      c.unit = f.unit;
      c.usualPrice = num(f.usualPrice);
      c.bestPrice = num(f.bestPrice);
      c.targetPrice = num(f.targetPrice);
      c.defaultLocation = f.defaultLocation;
    }, () => setEditing(null), formRetry('edit-catalog-' + id, f));
  };

  const addToStock = product => {
    if (supabase) return runInventoryWorkflow('add_catalog_stock', { productId: product.id });
    update(d => {
      let s = d.stock.find(
        x => x.name === product.name && x.location === product.defaultLocation
      );

      if (!s) {
        s = defaultStock(product.name, product.defaultLocation);
        s.ean = product.ean || '';
        d.stock.push(s);
      }

      s.closed += 1;
      logMove(d, s, 'in', 1, 'Aus Angebote', 'stock');
    });
  };

  const savePrice = (p, shop) => {
    const key = p.id + '|' + shop;
    const v = parsePrice(offerPrice[key]);
    if (!v) return;

    update(d => {
      const c = d.catalog.find(x => x.id === p.id);
      if (!c) return;
      c.priceHistory = [
        ...(c.priceHistory || []),
        { date: today(), price: v, size: c.packSize, shop }
      ].slice(-150);
      if (v < c.bestPrice) c.bestPrice = Math.round(v * 100) / 100;
    }, () => setOfferPrice(o => ({ ...o, [key]: '' })), formRetry('price-' + key, v));
  };

  const deletePrice = (p, entry) =>
    update(d => {
      const c = d.catalog.find(x => x.id === p.id);
      if (!c) return;
      const i = (c.priceHistory || []).findIndex(
        h => h.date === entry.date && h.shop === entry.shop &&
          h.price === entry.price
      );
      if (i >= 0) c.priceHistory.splice(i, 1);
    });

  // Bewertung eines Preises (über den Grundpreis, damit Packungsgrößen egal sind)
  const verdictFor = (p, v, size) => {
    const ps = p.packSize || 1;
    const offerU = v / (size || ps);
    const usualU = p.usualPrice / ps;
    const targetU = p.targetPrice / ps;

    if (offerU <= targetU) return { kind: 'good', label: 'Top-Preis' };
    if (offerU <= usualU * 0.92) return { kind: 'mid', label: 'Guter Preis' };
    if (offerU < usualU) return { kind: 'mid', label: 'Kleiner Rabatt' };
    return { kind: 'bad', label: 'Kein Angebot' };
  };

  // Letzter bekannter Preis pro Geschäft
  const lastPrice = (p, shop) =>
    [...(p.priceHistory || [])]
      .reverse()
      .find(h => (h.shop || '').toLowerCase() === shop.toLowerCase());

  const shopsOf = p => {
    const extra = [...new Set(
      (p.priceHistory || []).map(h => (h.shop || '').trim()).filter(Boolean)
    )].filter(n => !SHOPS.some(x => x.toLowerCase() === n.toLowerCase()));
    return [...SHOPS, ...extra];
  };

  const offerStock = p =>
    data.stock
      .filter(s => s.name === p.name)
      .reduce((a, s) => a + s.closed + s.opened, 0);

  /* ----- Aktionen: Einkaufsliste ----- */

  const addShopping = e => {
    e.preventDefault();
    const name = shoppingName.trim();
    if (!name) return;
    return update(d => d.shopping.push({ id: crypto.randomUUID(), name, done: false, qty: 1 }),
      () => setShoppingName(''), formRetry('add-shopping', name));
  };

  const toggleShopping = id => {
    if (supabase) {
      const shopping = dataRef.current.shopping.find(x => x.id === id);
      if (!shopping) return false;
      return runInventoryWorkflow('set_shopping_done', { shopping, done: !shopping.done });
    }
    return update(d => {
      const it = d.shopping.find(s => s.id === id);
      if (!it) return;
      it.done = !it.done;

      // Automatische Einträge buchen den Einkauf in den Vorrat
      if (it.stockId) {
        const s = d.stock.find(x => x.id === it.stockId);
        if (s) {
          if (it.done) {
            s.closed += it.qty;
            logMove(d, s, 'in', it.qty, 'Eingekauft (Einkaufsliste)', 'stock');
          } else {
            const n = Math.min(s.closed, it.qty);
            if (n > 0) {
              s.closed -= n;
              logMove(d, s, 'out', n, 'Einkauf rückgängig', 'stock');
            }
          }
        }
      }
    });
  };

  const changeQty = (id, delta) =>
    update(d => {
      const it = d.shopping.find(s => s.id === id);
      if (it) it.qty = Math.max(1, (Number(it.qty) || 1) + delta);
    });

  const saveShopping = (id, f) => {
    update(d => {
      const it = d.shopping.find(x => x.id === id);
      if (!it) return;
      it.name = f.name.trim() || it.name;
      it.qty = Math.max(1, Math.round(num(f.qty)) || 1);
    }, () => setEditing(null), formRetry('edit-shopping-' + id, f));
  };

  const clearDone = () =>
    update(d => {
      d.shopping = d.shopping.filter(s => !s.done);
    });

  /* ----- Zutaten ----- */

  // Zutaten aus dem Vorrat abbuchen (zuerst geöffnete, dann geschlossene Packungen).
  // Zutaten, die nicht im Vorrat geführt werden, werden übersprungen.
  function consumeIngredients(d, meal, label) {
    const used = [];
    const missing = [];
    for (const ing of meal.ingredients || []) {
      const st = resolveStock(d.stock, ing);
      if (!st) continue;
      let need = Number(ing.qty) || 1;
      const a = Math.min(st.opened, need);
      st.opened -= a;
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

  function offerMissing(res) {
    let msg = res.used.length
      ? 'Aus dem Vorrat abgebucht: ' + res.used.join(', ') + '.'
      : '';

    if (res.missing.length) {
      const txt = res.missing.map(m => `${m.name} ×${m.qty}`).join(', ');
      if (confirm(`Im Vorrat fehlen: ${txt}.\\nAuf die Einkaufsliste setzen?`)) {
        update(d => {
          for (const m of res.missing) {
            const ex = d.shopping.find(x => !x.done && !x.auto && x.name === m.name);
            if (ex) ex.qty = (Number(ex.qty) || 1) + m.qty;
            else d.shopping.push({
              id: crypto.randomUUID(), name: m.name, done: false, qty: m.qty
            });
          }
        }, () => setMessage((msg + ' Fehlendes wurde auf die Einkaufsliste gesetzt.').trim()));
        return;
      } else {
        msg += ' Es fehlten: ' + txt + '.';
      }
    }
    if (msg) setMessage(msg.trim());
  }

  /* ----- Essensplan ----- */

  const reservedFor = (mealId, exceptDate) =>
    dataRef.current.plan
      .filter(p => !p.done && p.mealId === mealId && p.date !== exceptDate)
      .reduce((a, p) => a + p.portions, 0);

  const savePlan = (date, mealId, portions, onSuccess) =>
    update(d => {
      const meal = d.freezerMeals.find(m => m.id === mealId);
      if (!meal) return;
      const id = 'plan:' + date; // feste ID: ein Gericht pro Tag, keine Duplikate
      const rec = { id, date, mealId, mealName: meal.name, portions, done: false };
      const e = d.plan.find(x => x.id === id);
      if (e) Object.assign(e, rec);
      else d.plan.push(rec);
    }, onSuccess, formRetry('plan-' + date, [mealId, portions]));

  const removePlan = (date, onSuccess) =>
    update(d => {
      d.plan = d.plan.filter(x => x.id !== 'plan:' + date);
    }, onSuccess);

  // Leere Tage mit den ältesten Gerichten füllen (reihum, je 2 Portionen)
  const fillPlan = () => {
    const empty = days.filter(dt => !planByDate[dt]);
    if (!empty.length) {
      setMessage('Alle Tage sind schon geplant.');
      return;
    }
    if (!confirm('Leere Tage mit Vorschlägen füllen (älteste Gerichte zuerst)?')) return;

    let filled = 0;
    update(d => {
      const avail = new Map(d.freezerMeals.map(m => [
        m.id,
        m.portions - d.plan
          .filter(p => !p.done && p.mealId === m.id)
          .reduce((a, p) => a + p.portions, 0)
      ]));
      const cands = [...d.freezerMeals].sort((a, b) => a.date.localeCompare(b.date));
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
    }, () => setMessage(
      filled
        ? `${filled} Tage geplant. Du kannst jeden Tag mit „Ändern“ anpassen.`
        : 'Keine Gerichte mit freien Portionen vorhanden.'
    ));
  };

  // Complete past plans atomically in cloud mode; keep the local demo behavior.
  async function processPlans() {
    if (supabase && !readyRef.current) return;
    if (processingRef.current || mutationRef.current || pendingAdjustmentRef.current || fileActionRef.current || logoutPendingRef.current) return;
    const scope = captureScope();
    if (!isCurrentScope(scope)) return;

    const t = today();
    const due = dataRef.current.plan
      .filter(p => !p.done && p.date < t)
      .sort((a, b) => a.date.localeCompare(b.date));
    const cutoff = addDays(t, -60);
    const old = dataRef.current.plan.some(p => p.done && p.date < cutoff);
    const pending = pendingPlansRef.current;
    const planIds = [...new Set([...pending, ...due.map(p => p.id)])];
    if (!planIds.length && !old) return;

    const token = Symbol();
    processingRef.current = token;
    if (supabase) setPlanBusy(true);
    try {
      const notices = [];
      for (const planId of planIds) {
        if (!isCurrentScope(scope)) return;
        if (supabase && scope.hid) {
          pending.add(planId);
          try {
            // Replaying the same plan is safe even if a response was lost.
            const receipt = await completeMealPlan(supabase, scope.hid, planId);
            if (!isCurrentScope(scope)) return;
            const expected = planCompletionRows(planId, receipt);
            let snapshot;
            for (let attempt = 0; attempt < 3; attempt++) {
              const observed = { ids: new Set(expected.keys()), changed: false };
              adjustmentReadRef.current = observed;
              try {
                snapshot = await readPlanCompletion(supabase, scope.hid, expected);
              } finally {
                if (adjustmentReadRef.current === observed) adjustmentReadRef.current = null;
              }
              if (!isCurrentScope(scope)) return;
              if (!observed.changed) break;
              snapshot = null;
            }
            if (!snapshot) throw new Error('Bestand wurde gleichzeitig geändert.');
            applyConfirmed(snapshot.rows, snapshot.missing.map(([id, kind]) => ({ id, key: KEY_BY_KIND[kind] })));
            pending.delete(planId);
            if (receipt.shortfall > 0) {
              notices.push('Essensplan ' + planId + ': ' + receipt.shortfall + ' Portion(en) fehlten.');
            }
          } catch (error) {
            if (!isCurrentScope(scope)) return;
            notices.push('Essensplan konnte nicht abgeglichen werden: ' + (error.message || error));
          }
          continue;
        }

        const result = update(d => {
          const e = d.plan.find(x => x.id === planId);
          if (!e || e.done) return;
          e.done = true;
          const m = d.freezerMeals.find(x => x.id === e.mealId);
          if (!m) return;
          const n = Math.min(e.portions, m.portions);
          if (n > 0) {
            // zuerst M-Portionen, dann S-Portionen abbuchen
            const medium = m.portions - (m.small || 0);
            const takeS = Math.max(0, n - medium);
            m.portions -= n;
            m.small = Math.max(0, (m.small || 0) - takeS);
            logMove(d, m, 'out', n, 'Geplant: ' + fmtDate(e.date), 'freezer');
          }
        }, undefined, undefined, true);
        if (supabase && !(await result)) return;
      }

      if (old && isCurrentScope(scope)) {
        const cleanup = update(d => {
          d.plan = d.plan.filter(p => !(p.done && p.date < cutoff && !pending.has(p.id)));
        }, undefined, undefined, true);
        if (supabase) await cleanup;
      }
      if (notices.length && isCurrentScope(scope)) setMessage(notices.join(' '));
    } catch (error) {
      if (isCurrentScope(scope)) setMessage('Fehler bei der Synchronisierung: ' + (error.message || error));
    } finally {
      if (processingRef.current === token) {
        processingRef.current = false;
        if (supabase) setPlanBusy(false);
      }
    }
  }

  /* ----- Portionsgrößen (M / S) ----- */

  // 1 Portion entnehmen; ohne Größe zuerst M, sonst die vorhandene Größe
  const takeMeal = (id, size) => {
    if (supabase) {
      const meal = dataRef.current.freezerMeals.find(x => x.id === id);
      if (!meal || meal.portions <= 0) return false;
      const quantity = size || (meal.portions > (meal.small || 0) ? 'M' : 'S');
      return adjustInventory(id, quantity, -1);
    }
    return update(d => {
      const m = d.freezerMeals.find(x => x.id === id);
      if (!m || m.portions <= 0) return;
      const small = Math.min(m.small || 0, m.portions);
      const medium = m.portions - small;
      if (size === 'S' && small <= 0) return;
      if (size === 'M' && medium <= 0) return;
      const useS = size ? size === 'S' : medium <= 0;
      const mixed = small > 0;

      m.portions--;
      m.small = useS ? small - 1 : small;
      logMove(
        d, m, 'out', 1,
        [m.portions === 0 ? 'Letzte Portion' : '', mixed ? 'Größe ' + (useS ? 'S' : 'M') : '']
          .filter(Boolean).join(' · '),
        'freezer'
      );
    });
  };

  const addMealPortion = (id, size) =>
    supabase ? adjustInventory(id, size, 1) : update(d => {
      const m = d.freezerMeals.find(x => x.id === id);
      if (!m) return;
      const small = m.small || 0;
      m.portions++;
      m.small = size === 'S' ? small + 1 : small;
      logMove(d, m, 'in', 1, small > 0 || size === 'S' ? 'Größe ' + size : '', 'freezer');
    });

  // Fragt M- und S-Portionen ab; null = abgebrochen
  const askPortions = (textM, defM) => {
    const aM = prompt(textM, defM);
    if (aM === null) return null;
    const aS = prompt('Wie viele S-Portionen (klein)?', '0');
    if (aS === null) return null;
    return { nM: Math.round(num(aM)), nS: Math.round(num(aS)) };
  };

  /* ----- Kochen diese Woche ----- */

  const setCook = (slot, mealId, onSuccess) =>
    update(d => {
      const m = d.freezerMeals.find(x => x.id === mealId);
      if (!m) return;
      const id = 'cook:' + slot;
      const rec = { id, slot, mealId, name: m.name, instanceId: crypto.randomUUID() };
      const e = d.cooks.find(x => x.id === id);
      if (e) Object.assign(e, rec);
      else d.cooks.push(rec);
    }, onSuccess, formRetry('cook-' + slot, mealId));

  const removeCook = slot =>
    update(d => {
      d.cooks = d.cooks.filter(x => x.id !== 'cook:' + slot);
    });

  // Rezept gekocht: Zutaten abbuchen, optional Portionen einfrieren
  const cookDone = slot => {
    const c = dataRef.current.cooks.find(x => x.id === 'cook:' + slot);
    if (!c) return;
    const ask = askPortions('Wie viele M-Portionen (normal) friert ihr ein? (0 = keine)', '0');
    if (!ask) return;
    const { nM, nS } = ask;
    const n = nM + nS;
    if (supabase) {
      return runInventoryWorkflow('complete_cooking', { cook: c, medium: nM, small: nS }, offerMissing);
    }

    let res = { used: [], missing: [] };
    update(d => {
      const m = d.freezerMeals.find(x => x.id === c.mealId);
      if (m) {
        if (n > 0) {
          if (m.portions <= 0) {
            m.portions = n;
            m.small = nS;
            m.date = today();
          } else {
            m.portions += n;
            m.small = (m.small || 0) + nS;
          }
          logMove(
            d, m, 'in', n,
            nS > 0 ? `Gekocht (Wochenrezept) (${nM}× M, ${nS}× S)` : 'Gekocht (Wochenrezept)',
            'freezer'
          );
        }
        res = consumeIngredients(d, m, 'Gekocht: ' + m.name);
      }
      d.cooks = d.cooks.filter(x => x.id !== c.id);
    }, () => offerMissing(res));
  };

  // Neues Rezept = Gericht ohne Portionen (Vorlage im Gefrierschrank-Bereich)
  const createRecipe = async ({ name, recipeUrl, photo, pdf, ingredients }) => {
    const action = beginFileAction();
    if (!action) return null;
    try {
      const draft = getFileDraft('create-recipe', [name, recipeUrl, ingredients], photo, pdf);
      const id = draft.id;
      const files = photo || pdf ? await prepareFiles(draft, action) : { photoPath: '', pdfPath: '' };
      if (!files || !currentFileAction(action)) return null;
      const { photoPath, pdfPath } = files;
      const meal = {
        id,
        name: name.trim(),
        date: today(),
        portions: 0,
        small: 0,
        location: LOC_FREEZER_BIG,
        box: '',
        category: '',
        photoPath,
        pdfPath,
        ingredients: cleanIngs(ingredients),
        recipeUrl: normUrl(recipeUrl),
        recipeText: ''
      };
      const result = update(d => d.freezerMeals.push(meal), () => fileDraftsRef.current.delete('create-recipe'), formRetry('create-recipe', [name, recipeUrl, ingredients, id, photoPath, pdfPath]));
      const saved = supabase ? await result : result;
      return saved && currentFileAction(action) ? id : null;
    } catch (error) {
      if (currentFileAction(action)) setMessage('Fehler beim Speichern des Rezepts: ' + (error.message || error));
      return null;
    } finally {
      finishFileAction(action);
    }
  };

  /* ----- Ausgaben ----- */

  const addPurchaseFree = e => {
    e.preventDefault();
    const amount = parsePrice(purchaseForm.amount);
    if (!amount) return;

    update(d => d.purchases.push({
      id: crypto.randomUUID(),
      date: purchaseForm.date,
      shop: purchaseForm.shop,
      name: purchaseForm.note.trim() || 'Einkauf',
      qty: 1,
      price: amount,
      usual: 0,
      saving: 0
    }), () => setPurchaseForm({ ...purchaseForm, amount: '', note: '' }), formRetry('add-purchase', purchaseForm));
  };

  // „Gekauft“ in der Preistabelle: Ausgabe + Ersparnis erfassen, Vorrat erhöhen
  const buyProduct = (p, shop, last) => {
    const a = prompt(`Wie viele Packungen „${p.name}“ bei ${shop} gekauft?`, '1');
    const n = Math.round(num(a));
    if (!n) return;

    const price = last.size
      ? (last.price / last.size) * (p.packSize || 1)
      : last.price;

    if (supabase) {
      return runInventoryWorkflow('register_purchase', { productId: p.id, shop, qty: n, observation: last }, () => {
        setMessage(`${n}× ${p.name} bei ${shop} erfasst und zum Vorrat hinzugefügt.`);
      });
    }
    update(d => {
      d.purchases.push({
        id: crypto.randomUUID(),
        date: today(),
        shop,
        name: p.name,
        productId: p.id,
        qty: n,
        price: Math.round(price * 100) / 100,
        usual: p.usualPrice,
        saving: Math.max(0, (p.usualPrice - price) * n)
      });

      let st = d.stock.find(
        x => x.name === p.name && x.location === p.defaultLocation
      );
      if (!st) {
        st = defaultStock(p.name, p.defaultLocation);
        st.ean = p.ean || '';
        d.stock.push(st);
      }
      st.closed += n;
      logMove(d, st, 'in', n, 'Eingekauft bei ' + shop, 'stock');
    }, () => {
      setMessage(`${n}× ${p.name} bei ${shop} erfasst und zum Vorrat hinzugefügt.`);
    }, formRetry('buy-' + p.id + '-' + shop, [n, price]));
  };

  /* ----- Abgeleitete Daten ----- */

  const q = search.toLowerCase();

  const stockFiltered = useMemo(
    () => data.stock.filter(x => x.name.toLowerCase().includes(q)),
    [data.stock, search]
  );

  const mealsView = useMemo(() => {
    const list = data.freezerMeals.filter(
      x => x.name.toLowerCase().includes(q) &&
        (!mealCat || x.category === mealCat) &&
        (mealStatus === 'all' ||
          (mealStatus === 'in' ? x.portions > 0 : x.portions <= 0))
    );
    if (mealSort === 'age') list.sort((a, b) => a.date.localeCompare(b.date));
    else if (mealSort === 'name') list.sort((a, b) => a.name.localeCompare(b.name, 'de'));
    else if (mealSort === 'cat') {
      list.sort((a, b) =>
        (a.category || 'zzz').localeCompare(b.category || 'zzz', 'de') ||
        a.date.localeCompare(b.date)
      );
    }
    // Leere Gerichte immer ans Ende (stabile Sortierung)
    list.sort((a, b) => (a.portions <= 0) - (b.portions <= 0));
    return list;
  }, [data.freezerMeals, search, mealSort, mealCat, mealStatus]);

  const freezerLogAll = useMemo(
    () => groupLog(data.freezerLog.filter(x => x.scope === 'freezer')),
    [data.freezerLog]
  );
  const stockLogAll = useMemo(
    () => groupLog(data.freezerLog.filter(x => x.scope === 'stock')),
    [data.freezerLog]
  );
  const freezerLog = useMemo(
    () => freezerLogAll.filter(x => x.name.toLowerCase().includes(q)),
    [freezerLogAll, search]
  );
  const stockLog = useMemo(
    () => stockLogAll.filter(x => x.name.toLowerCase().includes(q)),
    [stockLogAll, search]
  );

  const catalogView = useMemo(
    () => data.catalog
      .filter(p => p.name.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name, 'de')),
    [data.catalog, search]
  );

  const expiring = useMemo(
    () => data.stock
      .filter(x => x.expiry && x.closed + x.opened > 0 && daysUntil(x.expiry) <= 14)
      .sort((a, b) => a.expiry.localeCompare(b.expiry)),
    [data.stock]
  );

  const lowCount = data.stock.filter(
    s => s.min > 0 && s.closed + s.opened < s.min
  ).length;

  const totalPortions = data.freezerMeals.reduce(
    (a, x) => a + Number(x.portions || 0), 0
  );

  const totalStockUnits = data.stock.reduce(
    (a, x) => a + Number(x.closed || 0) + Number(x.opened || 0), 0
  );

  const doneCount = data.shopping.filter(x => x.done).length;

  const days = Array.from({ length: PLAN_DAYS }, (_, i) => addDays(todayStr, i));
  const planByDate = useMemo(
    () => Object.fromEntries(data.plan.map(p => [p.date, p])),
    [data.plan]
  );
  const plannedByMeal = useMemo(() => {
    const m = {};
    data.plan.forEach(p => {
      if (!p.done) m[p.mealId] = (m[p.mealId] || 0) + p.portions;
    });
    return m;
  }, [data.plan]);

  const monthPurchases = useMemo(
    () => data.purchases
      .filter(x => x.date.slice(0, 7) === spendMonth)
      .sort((a, b) => b.date.localeCompare(a.date)),
    [data.purchases, spendMonth]
  );
  const spendTotal = monthPurchases.reduce((a, x) => a + x.price * x.qty, 0);
  const saveTotal = monthPurchases.reduce((a, x) => a + (x.saving || 0), 0);
  const spendByShop = Object.entries(
    monthPurchases.reduce((acc, x) => {
      acc[x.shop] = (acc[x.shop] || 0) + x.price * x.qty;
      return acc;
    }, {})
  ).sort((a, b) => b[1] - a[1]);
  const last6 = Array.from({ length: 6 }, (_, i) => {
    const ym = shiftMonth(spendMonth, i - 5);
    const byShop = {};
    data.purchases
      .filter(x => x.date.slice(0, 7) === ym)
      .forEach(x => {
        byShop[x.shop] = (byShop[x.shop] || 0) + x.price * x.qty;
      });
    return {
      ym,
      byShop,
      total: Object.values(byShop).reduce((a, v) => a + v, 0)
    };
  });
  const maxMonth = Math.max(1, ...last6.map(x => x.total));
  const legendShops = shopKeys(Object.assign({}, ...last6.map(m => m.byShop)));

  const catNames = data.categories.map(c => c.name);
  const effCat = stockCat || catNames[0] || LOC_PANTRY;
  const needs = computeNeeds(data);
  const cookBySlot = Object.fromEntries(data.cooks.map(c => [c.slot, c]));

  const stockGroups = (() => {
    const groups = data.categories.map(c => ({
      cat: c,
      items: stockFiltered.filter(x => x.location === c.name)
    }));
    const other = stockFiltered.filter(x => !catNames.includes(x.location));
    if (other.length) {
      groups.push({ cat: { id: '_other', name: 'Sonstige' }, items: other, virtual: true });
    }
    return search ? groups.filter(g => g.items.length) : groups;
  })();

  const nav = [
    ['home', 'Übersicht', LayoutDashboard],
    ['stock', 'Vorrat', Archive],
    ['freezer', 'Gefrierschrank', Snowflake],
    ['offers', 'Angebote', Tags],
    ['shopping', 'Einkaufsliste', ShoppingCart],
    ['spending', 'Ausgaben', Wallet]
  ];

  const isEditing = (kind, id) => editing?.kind === kind && editing.id === id;

  const searchBox = placeholder => (
    <div className="search">
      <Search size={16}/>
      <input
        placeholder={placeholder}
        value={search}
        onChange={e => setSearch(e.target.value)}
      />
    </div>
  );

  const viewSwitch = (view, setView, logCount, resetSearch = true) => (
    <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
      <button
        type="button"
        className={view === 'stock' ? 'primary' : 'secondary'}
        onClick={() => { setView('stock'); if (resetSearch) setSearch(''); }}
      >
        Bestand
      </button>
      <button
        type="button"
        className={view === 'log' ? 'primary' : 'secondary'}
        onClick={() => { setView('log'); if (resetSearch) setSearch(''); }}
      >
        <History size={16}/> Bewegungen ({logCount})
      </button>
    </div>
  );

  // Anmeldebildschirm
  if (supabase && !session) {
    return (
      <div className="auth-wrap">
        <div className="auth card">
          <div className="brand">
            <Snowflake/> Vorratsmanager
          </div>

          <h1>{authMode === 'login' ? 'Anmelden' : 'Konto erstellen'}</h1>

          <p>Privater Zugang für euren Haushalt.</p>

          <form onSubmit={e => { e.preventDefault(); auth(); }}>
            <label>
              E-Mail-Adresse
              <input
                type="email"
                required
                value={email}
                onChange={e => setEmail(e.target.value)}
              />
            </label>

            <label>
              Passwort
              <input
                type="password"
                minLength="6"
                required
                value={password}
                onChange={e => setPassword(e.target.value)}
              />
            </label>

            <button className="primary" disabled={busy}>
              {busy
                ? 'Einen Moment…'
                : authMode === 'login' ? 'Anmelden' : 'Registrieren'}
            </button>
          </form>

          <button
            className="link"
            onClick={() => setAuthMode(authMode === 'login' ? 'signup' : 'login')}
          >
            {authMode === 'login' ? 'Konto erstellen' : 'Ich habe bereits ein Konto'}
          </button>

          {message && <p className="notice">{message}</p>}
        </div>
      </div>
    );
  }

  return (
    <div className="app">
      <style>{`
        .offer-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.5fr);gap:20px;align-items:start}
        @media(max-width:860px){.offer-grid{grid-template-columns:1fr}}
        .price-table{width:100%;border-collapse:collapse;font-size:14px}
        .price-table th{text-align:left;font-weight:600;font-size:12px;color:#6b7068;padding:6px 8px;border-bottom:1px solid #dfe2d8;white-space:nowrap}
        .price-table td{padding:6px 8px;border-bottom:1px solid #eceee6;white-space:nowrap;vertical-align:middle}
        .price-table tr.best td{background:#eef6f0}
        .stock-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
        .stock-card{border:1px solid #dfe2d8;border-radius:12px;padding:10px;background:#fff;display:flex;flex-direction:column;gap:6px}
        .stock-card .sc-name{font-size:14px;line-height:1.2}
        .stock-card .sc-row{display:flex;justify-content:space-between;align-items:center;font-size:13px}
        .stock-card .sc-row button{padding:2px 6px}
        .stock-card .sc-actions{display:flex;gap:6px;justify-content:flex-end;margin-top:auto}
        .cook-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;margin-top:12px}
        .cook-card{border:1px solid #dfe2d8;border-radius:12px;padding:12px;background:#fff;display:flex;flex-direction:column;gap:8px;min-height:140px}
        .cook-ings{margin:0;padding-left:18px;font-size:13px}
        .meal-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:10px}
        .meal-card{border:1px solid #dfe2d8;border-radius:12px;padding:10px;display:flex;flex-direction:column;gap:6px;min-height:230px;background:#fff}
        .meal-card .plan-photo{height:84px}
        .meal-card .meal-actions{display:flex;gap:6px;flex-wrap:wrap;margin-top:auto}
        .plan-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-top:12px}
        .plan-card{border:1px solid #dfe2d8;border-radius:12px;padding:10px;display:flex;flex-direction:column;gap:4px;min-height:170px;background:#fff}
        .plan-card.today{border:2px solid #2f6f4f}
        .plan-head{display:flex;justify-content:space-between;align-items:center;font-size:13px}
        .plan-photo{height:70px;border-radius:8px;overflow:hidden;background:#eef6f0;display:flex;align-items:center;justify-content:center;color:#2f6f4f}
        .plan-photo img{width:100%;height:100%;object-fit:cover}
        .plan-name{font-size:14px;line-height:1.2}
        .plan-add{flex:1;border:2px dashed #c9ccc2;background:transparent;border-radius:10px;cursor:pointer;color:#2f6f4f;display:flex;align-items:center;justify-content:center;gap:6px;font-weight:600;min-height:100px}
      `}</style>

      <header>
        <div className="brand">
          <span className="brand-icon">
            <Snowflake size={20}/>
          </span>

          <div>
            <b>Vorratsmanager</b>
            <small>Bestand und Sparen im Haushalt</small>
          </div>
        </div>

        <div className="header-right">
          <span className={
            supabase ? (cloudReady ? 'sync' : 'sync pending') : 'local'
          }>
            {supabase
              ? cloudReady
                ? <><Cloud size={15}/> Synchronisiert</>
                : cloudLoading || !household
                  ? <><RefreshCw size={15}/> Verbinde…</>
                  : <><CloudOff size={15}/> Nicht synchronisiert</>
              : <><CloudOff size={15}/> Lokaler Modus</>}
          </span>

          {session && (
            <button className="icon-btn" title="Abmelden" disabled={busy} onClick={logout}>
              <LogOut size={17}/>
            </button>
          )}
        </div>
      </header>

      {supabase && !household && session && (
        <div className="setup card">
          <h2>Haushalt einrichten</h2>

          <p>
            Erstelle einen Haushalt und teile den Code mit anderen Haushaltsmitgliedern,
            oder gib den Code ein, den du erhalten hast.
          </p>

          <div className="setup-grid">
            <form onSubmit={e => { e.preventDefault(); createHome(); }}>
              <h3>Haushalt erstellen</h3>

              <input
                value={houseName}
                onChange={e => setHouseName(e.target.value)}
                placeholder="Name des Haushalts"
              />

              <button className="primary" disabled={busy}>
                Haushalt erstellen
              </button>
            </form>

            <form onSubmit={e => { e.preventDefault(); joinHome(); }}>
              <h3>Haushalt beitreten</h3>

              <input
                value={joinCode}
                onChange={e => setJoinCode(e.target.value)}
                placeholder="Einladungscode"
              />

              <button className="secondary" disabled={busy}>
                Beitreten
              </button>
            </form>
          </div>

          {message && <p className="notice">{message}</p>}
        </div>
      )}

      <nav>
        {nav.map(([id, label, Icon]) => (
          <button
            key={id}
            className={tab === id ? 'active' : ''}
            disabled={!!supabase && (mutationBusy || planBusy || mealBusy || busy)}
            onClick={() => {
              setTab(id);
              setSearch('');
              setMessage('');
              setEditing(null);
            }}
          >
            <Icon size={17}/>
            <span>{label}</span>
          </button>
        ))}
      </nav>

      <main>
        {message && !pickerDay && !cookPicker && <div className="notice" role="status">{message}</div>}
        {cacheWarning && <p className="notice" role="alert">Lokale Speicherung fehlgeschlagen. Bitte Browser-Speicher prüfen.</p>}
        {supabase && household && !cloudReady && (
          <div className="notice">
            <p>Cloud-Daten noch nicht bestätigt. Nur-Lese-Ansicht.</p>
            {!cloudLoading && !busy && <button type="button" className="secondary" onClick={() => loadCloud(household.id, activeUserRef.current)}>Cloud-Daten erneut laden</button>}
          </div>
        )}
        {mutationBusy && <p className="muted" role="status">Änderungen werden gespeichert…</p>}
        {adjustmentPending && !mutationBusy && (
          <div className="notice" role="alert">
            <p>Bestandsänderung noch nicht vollständig bestätigt.</p>
            <button type="button" className="secondary" disabled={!cloudReady || busy || planBusy || mealBusy} onClick={retryInventoryAdjustment}>Bestandsänderung erneut versuchen</button>
          </div>
        )}
        <fieldset disabled={!!supabase && (!cloudReady || mutationBusy || adjustmentPending || planBusy || mealBusy || busy)} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>

        {/* ÜBERSICHT */}
        {tab === 'home' && (
          <>
            <div className="page-title">
              <div>
                <p className="eyebrow">ÜBERSICHT</p>
                <h1>Was haben wir zu Hause?</h1>
                <p>
                  Ein schneller Überblick über Vorrat,
                  Gefrierschrank und Einkäufe.
                </p>
              </div>
            </div>

            <div className="stats">
              <div className="stat">
                <span>Erfasste Produkte</span>
                <b>{data.stock.length}</b>
                <small>
                  ca. {totalStockUnits} Einheiten
                  {lowCount > 0 ? ` · ${lowCount} unter Mindestbestand` : ''}
                </small>
              </div>

              <div className="stat">
                <span>Eingefrorene Portionen</span>
                <b>{totalPortions}</b>
                <small>{data.freezerMeals.filter(m => m.portions > 0).length} vorrätig · {data.freezerMeals.length} Gerichte gesamt</small>
              </div>

              <div className="stat">
                <span>Produkte im Katalog</span>
                <b>{data.catalog.length}</b>
                <small>Mit Referenzpreisen</small>
              </div>

              <div className="stat">
                <span>Einkaufsliste</span>
                <b>{data.shopping.filter(x => !x.done).length}</b>
                <small>Offen</small>
              </div>
            </div>

            <section className="card" style={{ marginBottom: 16 }}>
              <div
                style={{
                  display: 'flex', justifyContent: 'space-between',
                  alignItems: 'center', gap: 8, flexWrap: 'wrap'
                }}
              >
                <div>
                  <h2 style={{ margin: 0 }}>Essensplan · nächste {PLAN_DAYS} Tage</h2>
                  <small className="muted">
                    Die Portionen werden am Ende des Tages (00:00 Uhr) automatisch
                    aus dem Gefrierschrank abgebucht.
                  </small>
                </div>

                <button type="button" className="secondary" onClick={fillPlan}>
                  <Plus size={15}/> Vorschläge für leere Tage
                </button>
              </div>

              <div className="plan-grid">
                {days.map((dt, i) => {
                  const e = planByDate[dt];
                  const meal = e && data.freezerMeals.find(m => m.id === e.mealId);
                  const url = meal && fileUrls[meal.photoPath];

                  return (
                    <div key={dt} className={'plan-card' + (i === 0 ? ' today' : '')}>
                      <div className="plan-head">
                        <b>{dayLabel(dt)}</b>
                        {i === 0 && <span style={badgeStyle('info')}>Heute</span>}
                      </div>

                      {e ? (
                        <>
                          <div className="plan-photo">
                            {url
                              ? <img src={url} alt={'Rezept: ' + e.mealName}/>
                              : <Snowflake size={26}/>}
                          </div>

                          <b className="plan-name">{meal?.name || e.mealName}</b>

                          <small>
                            {e.portions} {e.portions === 1 ? 'Portion' : 'Portionen'}
                            {!meal && ' · Gericht gelöscht'}
                          </small>

                          <div style={{ display: 'flex', gap: 6, marginTop: 'auto' }}>
                            <button
                              type="button"
                              className="secondary"
                              onClick={() => setPickerDay(dt)}
                            >
                              <Pencil size={14}/> Ändern
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              title="Entfernen"
                              onClick={() => removePlan(dt)}
                            >
                              <X size={15}/>
                            </button>
                          </div>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="plan-add"
                          onClick={() => setPickerDay(dt)}
                        >
                          <Plus size={16}/> Essen planen
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="card" style={{ marginBottom: 16 }}>
              <h2 style={{ margin: 0 }}>Kochen diese Woche</h2>
              <small className="muted">
                Wählt die {COOK_SLOTS} Rezepte der Woche. Fehlende Zutaten
                kommen automatisch auf die Einkaufsliste.
              </small>

              <div className="cook-grid">
                {Array.from({ length: COOK_SLOTS }, (_, i) => i + 1).map(slot => {
                  const c = cookBySlot[slot];
                  const meal = c && data.freezerMeals.find(m => m.id === c.mealId);
                  const url = meal && fileUrls[meal.photoPath];
                  const pdf = meal && fileUrls[meal.pdfPath];

                  return (
                    <div key={slot} className="cook-card">
                      <div className="plan-head"><b>Kochen {slot}</b></div>

                      {meal ? (
                        <>
                          <div style={{ display: 'flex', gap: 10 }}>
                            {url ? (
                              <img
                                src={url}
                                alt={'Rezept: ' + meal.name}
                                style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 10, flex: 'none' }}
                              />
                            ) : (
                              <div className="plan-photo" style={{ width: 64, height: 64, flex: 'none' }}>
                                <Snowflake size={24}/>
                              </div>
                            )}

                            <div>
                              <b>{meal.name}</b>
                              {meal.category && <small style={{ display: 'block' }}>{meal.category}</small>}
                              {pdf && (
                                <small style={{ display: 'block' }}>
                                  <a href={pdf} target="_blank" rel="noreferrer">
                                    <FileText size={12}/> Rezept (PDF)
                                  </a>
                                </small>
                              )}
                              {meal.recipeUrl && (
                                <small style={{ display: 'block' }}>
                                  <a href={meal.recipeUrl} target="_blank" rel="noreferrer">
                                    <ExternalLink size={12}/> Rezept-Link
                                  </a>
                                </small>
                              )}
                            </div>
                          </div>

                          {meal.ingredients?.length > 0 ? (
                            <ul className="cook-ings">
                              {meal.ingredients.map((ing, k) => {
                                const st = resolveStock(data.stock, ing);
                                const have = st ? st.closed + st.opened : 0;
                                const need = st
                                  ? (needs.byStock.get(st.id)?.need || ing.qty)
                                  : 0;
                                const ok = st && have >= need;
                                return (
                                  <li
                                    key={k}
                                    style={{ color: st ? (ok ? '#2e7d32' : '#b42318') : '#8a5a00' }}
                                  >
                                    {ok ? '✓' : st ? '✗' : '•'} {ing.name || st?.name} ×{ing.qty}
                                    {st && !ok ? ` (Vorrat: ${have})` : ''}
                                    {!st ? ' (nicht im Vorrat)' : ''}
                                  </li>
                                );
                              })}
                            </ul>
                          ) : (
                            <small style={{ color: '#8a5a00' }}>
                              Keine Zutaten hinterlegt.{' '}
                              <button
                                type="button"
                                className="link"
                                onClick={() => {
                                  setMealStatus('all');
                                  setMealCat('');
                                  setSearch('');
                                  setFreezerView('stock');
                                  setTab('freezer');
                                  startEdit('meal', meal.id);
                                }}
                              >
                                Zutaten ergänzen
                              </button>
                            </small>
                          )}

                          <div style={{ display: 'flex', gap: 6, marginTop: 'auto', flexWrap: 'wrap' }}>
                            <button type="button" className="primary" onClick={() => cookDone(slot)}>
                              <Check size={15}/> Gekocht
                            </button>
                            <button type="button" className="secondary" onClick={() => setCookPicker(slot)}>
                              <Pencil size={14}/> Ändern
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              title="Entfernen"
                              onClick={() => removeCook(slot)}
                            >
                              <X size={15}/>
                            </button>
                          </div>
                        </>
                      ) : (
                        <button type="button" className="plan-add" onClick={() => setCookPicker(slot)}>
                          <Plus size={16}/> Rezept wählen
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            <div className="two-col">
              <section className="card">
                <h2><Clock size={18}/> Läuft bald ab</h2>

                {expiring.map(x => {
                  const info = expiryInfo(x.expiry);
                  return (
                    <div className="compact-row" key={x.id}>
                      <span
                        style={{
                          width: 10, height: 10, borderRadius: '50%', flex: 'none',
                          background: info?.kind === 'bad' ? '#c62828' : '#f9a825'
                        }}
                      />
                      <div>
                        <b>{x.name}</b>
                        <small>
                          MHD {fmtDate(x.expiry)} · {x.closed + x.opened} {x.unit}
                          {info && <span style={badgeStyle(info.kind)}>{info.text}</span>}
                        </small>
                      </div>
                    </div>
                  );
                })}

                {!expiring.length && (
                  <p className="muted">In den nächsten 14 Tagen läuft nichts ab.</p>
                )}
              </section>

              <section className="card">
                <h2>Offene Einkaufsliste</h2>

                {data.shopping
                  .filter(x => !x.done)
                  .slice(0, 5)
                  .map(x => (
                    <div className="compact-row" key={x.id}>
                      <span className="dot"/>
                      <b>{x.qty > 1 ? `${x.qty}× ` : ''}{x.name}</b>
                    </div>
                  ))}

                {!data.shopping.some(x => !x.done) && (
                  <p className="muted">Keine offenen Produkte.</p>
                )}
              </section>
            </div>

            <div className="card tip">
              <AlertTriangle size={18}/>

              <div>
                <b>Spartipp</b>
                <p>
                  Prüft vor dem Kauf eines Angebots den Bestand.
                  Die App zeigt den erfassten Vorrat neben dem Zielpreis an.
                </p>
              </div>
            </div>
          </>
        )}

        {/* VORRAT */}
        {tab === 'stock' && (
          <>
            <div className="page-title">
              <div>
                <p className="eyebrow">BESTAND</p>
                <h1>Vorrat</h1>
                <p>
                  Produkte nach Kategorien: geschlossene und geöffnete Packungen.
                </p>
              </div>
            </div>

            {viewSwitch(stockView, setStockView, stockLogAll.length)}

            {stockView === 'stock' && (
              <>
                <section className="card" style={{ marginBottom: 16 }}>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <button
                      type="button"
                      className="primary"
                      onClick={() => setScanTarget('stock')}
                    >
                      <ScanLine size={16}/> Barcode scannen
                    </button>

                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setShowStockForm(true)}
                    >
                      <Plus size={16}/> Manuell hinzufügen
                    </button>

                    <select
                      value={effCat}
                      onChange={e => setStockCat(e.target.value)}
                      style={{ width: 'auto' }}
                      title="Kategorie"
                    >
                      {catNames.map(n => <option key={n}>{n}</option>)}
                    </select>

                    <button
                      type="button"
                      className="secondary"
                      disabled={!scanned}
                      onClick={saveScanned}
                    >
                      <Plus size={16}/> Im Bestand speichern
                    </button>
                  </div>

                  {scanned && (
                    <div
                      style={{
                        marginTop: 10, display: 'flex', gap: 10,
                        alignItems: 'center', flexWrap: 'wrap'
                      }}
                    >
                      <span>
                        <b>{scanned.name}</b>{' '}
                        <small className="muted">EAN {scanned.ean}</small>
                        {scanned.knownId && (
                          <span style={badgeStyle('info')}>bereits im Vorrat</span>
                        )}
                      </span>

                      <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        Anzahl
                        <input
                          type="number"
                          min="1"
                          style={{ width: 70 }}
                          value={scanQty}
                          onChange={e => setScanQty(e.target.value)}
                        />
                      </label>

                      <button
                        type="button"
                        className="icon-btn"
                        title="Verwerfen"
                        onClick={() => setScanned(null)}
                      >
                        <X size={16}/>
                      </button>
                    </div>
                  )}
                </section>

                {showStockForm && (
                  <form className="form-card card" onSubmit={addStock}>
                    <h2><Plus size={18}/> Produkt manuell hinzufügen</h2>

                    <div className="form-grid">
                      <label>
                        Produkt
                        <input
                          required
                          placeholder="z. B. Basmatireis"
                          value={stockForm.name}
                          onChange={e =>
                            setStockForm({ ...stockForm, name: e.target.value })
                          }
                        />
                      </label>

                      <label>
                        Kategorie
                        <select
                          value={stockForm.location}
                          onChange={e =>
                            setStockForm({ ...stockForm, location: e.target.value })
                          }
                        >
                          {catNames.map(l => <option key={l}>{l}</option>)}
                        </select>
                      </label>

                      <label>
                        Geschlossene Packungen
                        <input
                          type="number"
                          min="0"
                          value={stockForm.closed}
                          onChange={e =>
                            setStockForm({ ...stockForm, closed: e.target.value })
                          }
                        />
                      </label>

                      <label>
                        Geöffnete Packungen
                        <input
                          type="number"
                          min="0"
                          value={stockForm.opened}
                          onChange={e =>
                            setStockForm({ ...stockForm, opened: e.target.value })
                          }
                        />
                      </label>

                      <label>
                        Einheit
                        <select
                          value={stockForm.unit}
                          onChange={e =>
                            setStockForm({ ...stockForm, unit: e.target.value })
                          }
                        >
                          {STOCK_UNITS.map(u => <option key={u}>{u}</option>)}
                        </select>
                      </label>

                      <label>
                        MHD (optional)
                        <input
                          type="date"
                          value={stockForm.expiry}
                          onChange={e =>
                            setStockForm({ ...stockForm, expiry: e.target.value })
                          }
                        />
                      </label>

                      <label>
                        Mindestbestand (0 = aus)
                        <input
                          type="number"
                          min="0"
                          value={stockForm.min}
                          onChange={e =>
                            setStockForm({ ...stockForm, min: e.target.value })
                          }
                        />
                      </label>
                    </div>

                    {stockForm.ean && (
                      <small className="muted">Barcode: {stockForm.ean}</small>
                    )}

                    <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                      <button className="primary">
                        <Plus size={16}/> Im Bestand speichern
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => setShowStockForm(false)}
                      >
                        <X size={16}/> Schließen
                      </button>
                    </div>
                  </form>
                )}

                <div className="list-head">
                  <h2>Das ist zu Hause ({data.stock.length})</h2>

                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    {searchBox('Produkt suchen…')}
                    <button type="button" className="secondary" onClick={addCategory}>
                      <Plus size={15}/> Kategorie hinzufügen
                    </button>
                  </div>
                </div>

                {stockGroups.map(({ cat, items, virtual }) => (
                  <section key={cat.id} style={{ marginBottom: 20 }}>
                    <div
                      style={{
                        display: 'flex', alignItems: 'center',
                        justifyContent: 'space-between', gap: 8, margin: '8px 0'
                      }}
                    >
                      <h3 style={{ margin: 0 }}>
                        {cat.name}{' '}
                        <small className="muted">({items.length})</small>
                      </h3>

                      {!virtual && (
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            type="button"
                            className="secondary"
                            title="Produkt in dieser Kategorie scannen"
                            onClick={() => {
                              setStockCat(cat.name);
                              setScanTarget('stock');
                            }}
                          >
                            <Plus size={14}/> Produkt
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            title="Kategorie löschen"
                            onClick={() => deleteCategory(cat)}
                          >
                            <Trash2 size={15}/>
                          </button>
                        </div>
                      )}
                    </div>

                    {!items.length ? (
                      <p className="muted">Noch keine Produkte.</p>
                    ) : (
                      <div className="stock-grid">
                        {items.map(x => {
                          if (isEditing('stock', x.id)) {
                            return (
                              <div key={x.id} style={{ gridColumn: '1 / -1' }}>
                                <EditForm
                                  fields={stockFields(catNames)}
                                  initial={x}
                                  onCancel={cancelEdit}
                                  onSave={f => saveStock(x.id, f)}
                                />
                              </div>
                            );
                          }

                          const exp = expiryInfo(x.expiry);
                          const low = x.min > 0 && x.closed + x.opened < x.min;

                          return (
                            <div className="stock-card" key={x.id}>
                              <b className="sc-name">{x.name}</b>

                              {virtual && <small className="muted">{x.location}</small>}

                              {(exp || low) && (
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                                  {exp && (
                                    <span style={{ ...badgeStyle(exp.kind), marginLeft: 0 }}>
                                      {exp.text}
                                    </span>
                                  )}
                                  {low && (
                                    <span style={{ ...badgeStyle('warn'), marginLeft: 0 }}>
                                      unter Min.
                                    </span>
                                  )}
                                </div>
                              )}

                              <div className="sc-row">
                                <span><b>{x.closed}</b> geschlossen</span>
                                <button
                                  type="button"
                                  title="Geschlossene Packung verbrauchen"
                                  disabled={x.closed <= 0}
                                  onClick={() => consumeStock(x.id, 'closed')}
                                >
                                  <Minus size={14}/>
                                </button>
                              </div>

                              <div className="sc-row">
                                <span><b>{x.opened}</b> geöffnet</span>
                                <button
                                  type="button"
                                  title="Geöffnete Packung verbrauchen"
                                  disabled={x.opened <= 0}
                                  onClick={() => consumeStock(x.id, 'opened')}
                                >
                                  <Minus size={14}/>
                                </button>
                              </div>

                              {x.expiry && !exp && (
                                <small className="muted">MHD {fmtDate(x.expiry)}</small>
                              )}

                              <div className="sc-actions">
                                <button
                                  type="button"
                                  title="Bearbeiten"
                                  onClick={() => startEdit('stock', x.id)}
                                >
                                  <Pencil size={14}/>
                                </button>
                                <button
                                  type="button"
                                  className="danger-icon"
                                  title="Löschen"
                                  onClick={() => deleteStock(x)}
                                >
                                  <Trash2 size={14}/>
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                ))}
              </>
            )}

            {stockView === 'log' && (
              <>
                <div className="list-head">
                  <h2>Bewegungen ({stockLog.length})</h2>
                  {searchBox('Produkt suchen…')}
                </div>

                <LogList
                  entries={stockLog}
                  empty="Noch keine Bewegungen. Jedes Hinzufügen oder Verbrauchen wird hier automatisch protokolliert."
                />
              </>
            )}
          </>
        )}

        {/* GEFRIERSCHRANK */}
        {tab === 'freezer' && (
          <>
            <div className="page-title">
              <div>
                <p className="eyebrow">GEFRIERSCHRANK</p>
                <h1>Zubereitete Gerichte</h1>
                <p>
                  {totalPortions} Portionen verfügbar ·
                  Großer und kleiner Gefrierschrank.
                </p>
              </div>
            </div>

            {viewSwitch(freezerView, setFreezerView, freezerLogAll.length)}

            {freezerView === 'stock' && (
              <>
                <div style={{ marginBottom: 12 }}>
                  <button
                    type="button"
                    className={showMealForm ? 'secondary' : 'primary'}
                    onClick={() => setShowMealForm(v => !v)}
                  >
                    {showMealForm
                      ? <><X size={16}/> Schließen</>
                      : <><Plus size={16}/> Zubereitung erfassen</>}
                  </button>
                </div>

                {showMealForm && (
                <form className="form-card card" onSubmit={addMeal}>
                  <h2><Plus size={18}/> Zubereitung erfassen</h2>

                  <div className="form-grid">
                    <label>
                      Name des Gerichts
                      <input
                        required
                        value={mealForm.name}
                        onChange={e =>
                          setMealForm({ ...mealForm, name: e.target.value })
                        }
                        placeholder="z. B. Linseneintopf"
                      />
                    </label>

                    <label>
                      Zubereitungsdatum
                      <input
                        type="date"
                        value={mealForm.date}
                        onChange={e =>
                          setMealForm({ ...mealForm, date: e.target.value })
                        }
                      />
                    </label>

                    <label>
                      Portionen M (normal)
                      <input
                        type="number"
                        min="0"
                        value={mealForm.portions}
                        onChange={e =>
                          setMealForm({ ...mealForm, portions: e.target.value })
                        }
                      />
                    </label>

                    <label>
                      Portionen S (klein)
                      <input
                        type="number"
                        min="0"
                        value={mealForm.portionsS}
                        onChange={e =>
                          setMealForm({ ...mealForm, portionsS: e.target.value })
                        }
                      />
                    </label>

                    <label>
                      Lagerort
                      <select
                        value={mealForm.location}
                        onChange={e =>
                          setMealForm({ ...mealForm, location: e.target.value })
                        }
                      >
                        {MEAL_LOCATIONS.map(l => <option key={l}>{l}</option>)}
                      </select>
                    </label>

                    <label>
                      Box
                      <input
                        value={mealForm.box}
                        onChange={e =>
                          setMealForm({ ...mealForm, box: e.target.value })
                        }
                        placeholder="Optional"
                      />
                    </label>

                    <label>
                      Kategorie
                      <select
                        value={mealForm.category}
                        onChange={e =>
                          setMealForm({ ...mealForm, category: e.target.value })
                        }
                      >
                        <option value="">–</option>
                        {MEAL_CATS.map(c => <option key={c}>{c}</option>)}
                      </select>
                    </label>

                    <label>
                      Rezept-Link
                      <input
                        value={mealForm.recipeUrl}
                        onChange={e =>
                          setMealForm({ ...mealForm, recipeUrl: e.target.value })
                        }
                        placeholder="Optional, z. B. chefkoch.de/…"
                      />
                    </label>

                    <label>
                      Rezepttext / Notizen
                      <textarea
                        rows={2}
                        value={mealForm.recipeText}
                        onChange={e =>
                          setMealForm({ ...mealForm, recipeText: e.target.value })
                        }
                        placeholder="Optional"
                      />
                    </label>

                    <label key={'ph' + mealFileKey}>
                      Foto der Rezept (optional)
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        capture="environment"
                        onChange={e => setMealPhotoFile(e.target.files?.[0] || null)}
                      />
                    </label>

                    <label key={'pd' + mealFileKey}>
                      Rezept als PDF (optional)
                      <input
                        type="file"
                        accept="application/pdf"
                        onChange={e => setMealPdfFile(e.target.files?.[0] || null)}
                      />
                    </label>
                  </div>

                  <IngredientsEditor
                    stock={data.stock}
                    value={mealIngredients}
                    onChange={setMealIngredients}
                  />

                  {mealPhotoPreview && (
                    <div style={{ margin: '12px 0' }}>
                      <img
                        src={mealPhotoPreview}
                        alt="Vorschau des Rezeptfotos"
                        style={{
                          width: 120, height: 120,
                          objectFit: 'cover', borderRadius: 12
                        }}
                      />
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => {
                          setMealPhotoFile(null);
                          setMealFileKey(k => k + 1);
                        }}
                      >
                        Foto entfernen
                      </button>
                    </div>
                  )}

                  <button className="primary" disabled={mealBusy}>
                    <Plus size={16}/> {mealBusy ? 'Speichern…' : 'Gericht speichern'}
                  </button>
                </form>
                )}

                <div className="list-head">
                  <h2>Bestand ({data.freezerMeals.length})</h2>
                  {searchBox('Gericht suchen…')}
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                  {[
                    ['all', 'Alle'],
                    ['in', 'Vorrätig'],
                    ['empty', `Leer (${data.freezerMeals.filter(m => m.portions <= 0).length})`]
                  ].map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      style={chipStyle(mealStatus === k)}
                      onClick={() => setMealStatus(k)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div
                  style={{
                    display: 'flex', gap: 8, flexWrap: 'wrap',
                    alignItems: 'center', marginBottom: 12
                  }}
                >
                  <button
                    type="button"
                    style={chipStyle(!mealCat)}
                    onClick={() => setMealCat('')}
                  >
                    Alle
                  </button>
                  {MEAL_CATS.filter(c =>
                    data.freezerMeals.some(m => m.category === c)
                  ).map(c => (
                    <button
                      key={c}
                      type="button"
                      style={chipStyle(mealCat === c)}
                      onClick={() => setMealCat(mealCat === c ? '' : c)}
                    >
                      {c}
                    </button>
                  ))}

                  <select
                    value={mealSort}
                    onChange={e => setMealSort(e.target.value)}
                    style={{ marginLeft: 'auto', width: 'auto' }}
                  >
                    <option value="age">Älteste zuerst</option>
                    <option value="name">Name A–Z</option>
                    <option value="cat">Nach Kategorie</option>
                  </select>
                </div>

                <p className="muted" style={{ fontSize: 13, margin: '0 0 12px' }}>
                  <span style={{ color: AGE_COLOR.new }}>●</span> unter 3 Monate ·{' '}
                  <span style={{ color: AGE_COLOR.mid }}>●</span> über 3 Monate ·{' '}
                  <span style={{ color: AGE_COLOR.old }}>●</span> über 6 Monate
                </p>

                <div className="meal-grid">
                {mealsView.map(x => {
                  if (isEditing('meal', x.id)) {
                    return (
                      <div key={x.id} style={{ gridColumn: '1 / -1' }}>
                      <EditForm
                        key={x.id}
                        fields={MEAL_FIELDS}
                        initial={{ ...x, portionsM: x.portions - (x.small || 0), portionsS: x.small || 0 }}
                        busy={mealBusy}
                        onCancel={cancelEdit}
                        onSave={f => saveMeal(x.id, f)}
                        extra={
                          <div style={{ margin: '8px 0', display: 'grid', gap: 8 }}>
                            <label>
                              Foto der Rezept ändern
                              <input
                                type="file"
                                accept="image/jpeg,image/png,image/webp"
                                capture="environment"
                                onChange={e => {
                                  setEditPhotoFile(e.target.files?.[0] || null);
                                  setEditPhotoRemove(false);
                                }}
                              />
                            </label>

                            {x.photoPath && !editPhotoFile && (
                              <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                                <input
                                  type="checkbox"
                                  checked={editPhotoRemove}
                                  onChange={e => setEditPhotoRemove(e.target.checked)}
                                />
                                Aktuelles Foto entfernen
                              </label>
                            )}

                            <label>
                              Rezept als PDF ändern
                              <input
                                type="file"
                                accept="application/pdf"
                                onChange={e => {
                                  setEditPdfFile(e.target.files?.[0] || null);
                                  setEditPdfRemove(false);
                                }}
                              />
                            </label>

                            {x.pdfPath && !editPdfFile && (
                              <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                                <input
                                  type="checkbox"
                                  checked={editPdfRemove}
                                  onChange={e => setEditPdfRemove(e.target.checked)}
                                />
                                Aktuelles PDF entfernen
                              </label>
                            )}

                            <IngredientsEditor
                              stock={data.stock}
                              value={editIngredients}
                              onChange={setEditIngredients}
                            />
                          </div>
                        }
                      />
                      </div>
                    );
                  }

                  const age = ageKey(x.date);
                  const empty = x.portions <= 0;
                  const url = fileUrls[x.photoPath];
                  const pdf = fileUrls[x.pdfPath];
                  const open = openRecipes[x.id];
                  const small = Math.min(x.small || 0, x.portions);
                  const medium = x.portions - small;

                  return (
                    <div
                      className="meal-card"
                      key={x.id}
                      style={{ opacity: empty ? 0.75 : 1 }}
                    >
                      <div className="plan-head">
                        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span
                            title={empty ? 'leer' : AGE_LABEL[age] || 'frisch'}
                            style={{
                              display: 'inline-block', width: 10, height: 10,
                              borderRadius: '50%',
                              background: empty ? '#bdbdbd' : AGE_COLOR[age]
                            }}
                          />
                          <small title={fmtDate(x.date)}>
                            {empty ? 'zuletzt ' + fmtDate(x.date) : daysSince(x.date) + ' Tage'}
                          </small>
                        </span>
                        {empty && <span style={badgeStyle('warn')}>Leer</span>}
                      </div>

                      <div className="plan-photo">
                        {url ? (
                          <a href={url} target="_blank" rel="noreferrer" title="Rezeptfoto öffnen" style={{ width: '100%', height: '100%' }}>
                            <img src={url} alt={'Rezept: ' + x.name}/>
                          </a>
                        ) : (
                          <Snowflake size={26}/>
                        )}
                      </div>

                      <b className="plan-name">{x.name}</b>

                      {x.category && (
                        <span style={{ ...badgeStyle('info'), marginLeft: 0, alignSelf: 'flex-start' }}>
                          {x.category}
                        </span>
                      )}

                      <div>
                        <b style={{ fontSize: 20 }}>{x.portions}</b>{' '}
                        <small>Portionen</small>
                        {small > 0 && (
                          <small style={{ display: 'block', fontWeight: 600 }}>
                            {medium > 0 ? `${medium}× M · ${small}× S` : 'alle S (klein)'}
                          </small>
                        )}
                        {plannedByMeal[x.id] > 0 && (
                          <small style={{ display: 'block' }}>{plannedByMeal[x.id]} geplant</small>
                        )}
                      </div>

                      <small style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                        {x.pdfPath && (
                          pdf
                            ? (
                              <a href={pdf} target="_blank" rel="noreferrer">
                                <FileText size={12}/> PDF
                              </a>
                            )
                            : <span className="muted">PDF lädt…</span>
                        )}
                        {x.recipeUrl && (
                          <a href={x.recipeUrl} target="_blank" rel="noreferrer">
                            <ExternalLink size={12}/> Link
                          </a>
                        )}
                        <button
                          type="button"
                          className="link"
                          onClick={() =>
                            setOpenRecipes(o => ({ ...o, [x.id]: !o[x.id] }))
                          }
                        >
                          {open ? 'Weniger' : 'Details'}
                        </button>
                      </small>

                      {open && (
                        <div style={{ fontSize: 13 }}>
                          <small style={{ display: 'block' }}>
                            {fmtDate(x.date)} · {x.location}
                            {x.box ? ' · ' + x.box : ''}
                          </small>
                          {x.ingredients?.length > 0 && (
                            <small style={{ display: 'block' }}>
                              Zutaten: {x.ingredients
                                .map(i => i.name + (i.qty > 1 ? ' ×' + i.qty : ''))
                                .join(' · ')}
                            </small>
                          )}
                          {x.recipeText && (
                            <p style={{ whiteSpace: 'pre-wrap', margin: '6px 0 0' }}>
                              {x.recipeText}
                            </p>
                          )}
                        </div>
                      )}

                      <div className="meal-actions">
                        {empty ? (
                          <button
                            className="primary"
                            title="Gericht erneut zubereitet: Portionen eintragen, Datum = heute"
                            onClick={() => {
                              const ask = askPortions('Wie viele M-Portionen (normal) habt ihr eingefroren?', '4');
                              if (!ask) return;
                              const { nM, nS } = ask;
                              const n = nM + nS;
                              if (!n) return;
                              if (supabase) return runInventoryWorkflow('recook_meal', { mealId: x.id, medium: nM, small: nS }, offerMissing);
                              let res = { used: [], missing: [] };
                              update(d => {
                                const m = d.freezerMeals.find(m => m.id === x.id);
                                if (m) {
                                  m.portions = n;
                                  m.small = nS;
                                  m.date = today();
                                  logMove(
                                    d, m, 'in', n,
                                    nS > 0 ? `Neu zubereitet (${nM}× M, ${nS}× S)` : 'Neu zubereitet',
                                    'freezer'
                                  );
                                  res = consumeIngredients(d, m, 'Gekocht: ' + m.name);
                                }
                              }, () => offerMissing(res));
                            }}
                          >
                            <Plus size={16}/> Neu gekocht
                          </button>
                        ) : (
                          <>
                            {small > 0 && medium > 0 ? (
                              <>
                                <button title="1 M-Portion entnehmen" onClick={() => takeMeal(x.id, 'M')}>
                                  <Minus size={16}/> 1 M entnehmen
                                </button>
                                <button title="1 S-Portion entnehmen" onClick={() => takeMeal(x.id, 'S')}>
                                  <Minus size={16}/> 1 S entnehmen
                                </button>
                              </>
                            ) : (
                              <button onClick={() => takeMeal(x.id)}>
                                <Minus size={16}/> 1 entnehmen
                              </button>
                            )}

                            <button title="1 M-Portion hinzufügen" onClick={() => addMealPortion(x.id, 'M')}>
                              <Plus size={16}/> M
                            </button>
                            <button title="1 S-Portion hinzufügen" onClick={() => addMealPortion(x.id, 'S')}>
                              <Plus size={16}/> S
                            </button>
                          </>
                        )}

                        <button title="Bearbeiten" onClick={() => startEdit('meal', x.id)}>
                          <Pencil size={16}/>
                        </button>

                        <button
                          className="danger-icon"
                          title="Gericht löschen"
                          onClick={() => {
                            if (!confirm(`„${x.name}“ endgültig löschen? Leere Gerichte bleiben sonst als Vorlage erhalten (inkl. Rezept).`)) return;
                            // Stored attachments are retained for verified cleanup.
                            if (supabase) return runInventoryWorkflow('delete_inventory_item', inventoryEditPayload('meal', x));
                            update(d => {
                              const m = d.freezerMeals.find(m => m.id === x.id);
                              if (m) logMove(d, m, 'out', m.portions, 'Gericht gelöscht', 'freezer');
                              d.freezerMeals = d.freezerMeals.filter(m => m.id !== x.id);
                            });
                          }}
                        >
                          <Trash2 size={16}/>
                        </button>
                      </div>
                    </div>
                  );
                })}
                </div>
              </>
            )}

            {freezerView === 'log' && (
              <>
                <div className="list-head">
                  <h2>Bewegungen ({freezerLog.length})</h2>
                  {searchBox('Gericht suchen…')}
                </div>

                <LogList
                  entries={freezerLog}
                  empty="Noch keine Bewegungen. Jedes Hinzufügen oder Entnehmen von Portionen wird hier automatisch protokolliert."
                />
              </>
            )}
          </>
        )}

        {/* ANGEBOTE */}
        {tab === 'offers' && (
          <>
            <div className="page-title">
              <div>
                <p className="eyebrow">BESSER EINKAUFEN</p>
                <h1>Angebote und Preise</h1>
                <p>
                  Vergleiche ein Angebot mit eurem üblichen Preis
                  und dem Zielpreis (standardmäßig −20 %).
                </p>
              </div>
            </div>

            <form className="form-card card" onSubmit={addCatalog}>
              <h2><Plus size={18}/> Neues Produkt beobachten</h2>

              <div className="form-grid">
                <label>
                  Name
                  <input
                    required
                    value={catalogForm.name}
                    onChange={e =>
                      setCatalogForm({ ...catalogForm, name: e.target.value })
                    }
                  />
                </label>

                <label>
                  Packungsgröße
                  <input
                    type="number"
                    min="1"
                    value={catalogForm.size}
                    onChange={e =>
                      setCatalogForm({ ...catalogForm, size: e.target.value })
                    }
                  />
                </label>

                <label>
                  Einheit
                  <select
                    value={catalogForm.unit}
                    onChange={e =>
                      setCatalogForm({ ...catalogForm, unit: e.target.value })
                    }
                  >
                    {CATALOG_UNITS.map(u => <option key={u}>{u}</option>)}
                  </select>
                </label>

                <label>
                  Üblicher Preis (€)
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={catalogForm.usual}
                    onChange={e =>
                      setCatalogForm({ ...catalogForm, usual: e.target.value })
                    }
                  />
                </label>

                <label>
                  Zielpreis (€)
                  <input
                    type="number"
                    step="0.01"
                    value={catalogForm.target}
                    onChange={e =>
                      setCatalogForm({ ...catalogForm, target: e.target.value })
                    }
                    placeholder="Automatisch: −20 %"
                  />
                </label>

                <label>
                  Üblicher Lagerort
                  <select
                    value={catalogForm.location}
                    onChange={e =>
                      setCatalogForm({ ...catalogForm, location: e.target.value })
                    }
                  >
                    {catNames.map(l => <option key={l}>{l}</option>)}
                  </select>
                </label>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className="primary">
                  <Plus size={16}/> Zur Beobachtung hinzufügen
                </button>

                <button
                  type="button"
                  className="secondary"
                  onClick={() => setScanTarget('catalog')}
                >
                  <ScanLine size={16}/> Barcode scannen
                </button>
              </div>

              {catalogForm.ean && (
                <small className="muted">Barcode: {catalogForm.ean}</small>
              )}
            </form>

            <div className="list-head">
              <h2>Beobachtete Produkte ({data.catalog.length})</h2>
              {searchBox('Produkt suchen…')}
            </div>

            {!catalogView.length && (
              <p className="muted">Keine Produkte gefunden.</p>
            )}

            <div className="catalog">
              {catalogView.map(p => {
                if (isEditing('catalog', p.id)) {
                  return (
                    <EditForm
                      key={p.id}
                      fields={catalogFields(catNames)}
                      initial={p}
                      onCancel={cancelEdit}
                      onSave={f => saveCatalog(p.id, f)}
                    />
                  );
                }

                const shops = shopsOf(p);
                const rows = shops.map(shop => ({ shop, last: lastPrice(p, shop) }));
                const cheapest = Math.min(
                  ...rows.filter(r => r.last).map(r => r.last.price / (r.last.size || p.packSize || 1)),
                  Infinity
                );
                const history = [...(p.priceHistory || [])].reverse();

                return (
                  <div className="card offer" key={p.id}>
                    <div className="offer-grid">

                      {/* Links: Produkt */}
                      <div>
                        <b style={{ fontSize: 17 }}>{p.name}</b>

                        <small style={{ display: 'block', marginTop: 4 }}>
                          Üblich {euro(p.usualPrice)}
                          {' · '}Bester Preis {euro(p.bestPrice)}
                          {' · '}Ziel {euro(p.targetPrice)}
                        </small>

                        <small style={{ display: 'block' }}>
                          Grundpreis üblich: {fmtUnitPrice(p.usualPrice, p.packSize, p.unit)}
                        </small>

                        <div style={{ margin: '10px 0' }}>
                          <span className="stock-tag">{offerStock(p)} zu Hause</span>
                        </div>

                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => addToStock(p)}
                          >
                            <Plus size={15}/> 1 zum Vorrat
                          </button>

                          <button
                            type="button"
                            className="secondary"
                            onClick={() =>
                              setOpenHistory(o => ({ ...o, [p.id]: !o[p.id] }))
                            }
                          >
                            <History size={15}/> Preisverlauf ({history.length})
                          </button>

                          <button
                            type="button"
                            className="icon-btn"
                            title="Bearbeiten"
                            onClick={() => startEdit('catalog', p.id)}
                          >
                            <Pencil size={15}/>
                          </button>

                          <button
                            type="button"
                            className="icon-btn"
                            title="Löschen"
                            onClick={() => {
                              if (!confirm(`„${p.name}“ aus der Beobachtung entfernen?`)) return;
                              update(d => {
                                d.catalog = d.catalog.filter(x => x.id !== p.id);
                              });
                            }}
                          >
                            <Trash2 size={15}/>
                          </button>
                        </div>
                      </div>

                      {/* Rechts: Preise je Supermarkt */}
                      <div style={{ overflowX: 'auto' }}>
                        <table className="price-table">
                          <thead>
                            <tr>
                              <th>Supermarkt</th>
                              <th>Letzter Preis</th>
                              <th>Grundpreis</th>
                              <th>Stand</th>
                              <th>Neuer Preis (€) · Gekauft</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rows.map(({ shop, last }) => {
                              const key = p.id + '|' + shop;
                              const size = last ? (last.size || p.packSize || 1) : 0;
                              const unitP = last ? last.price / size : 0;
                              const v = last ? verdictFor(p, last.price, size) : null;
                              const isBest = last && unitP === cheapest;
                              const typed = parsePrice(offerPrice[key]);

                              return (
                                <tr key={shop} className={isBest ? 'best' : ''}>
                                  <td><b>{shop}</b></td>
                                  <td>
                                    {last ? (
                                      <>
                                        {euro(last.price)}
                                        <span style={badgeStyle(
                                          v.kind === 'good' ? 'info' : v.kind === 'mid' ? 'warn' : 'bad'
                                        )}>
                                          {isBest ? '★ ' : ''}{v.label}
                                        </span>
                                      </>
                                    ) : <span className="muted">–</span>}
                                  </td>
                                  <td>
                                    {last
                                      ? fmtUnitPrice(last.price, size, p.unit)
                                      : <span className="muted">–</span>}
                                  </td>
                                  <td>
                                    {last ? fmtDate(last.date) : <span className="muted">–</span>}
                                  </td>
                                  <td>
                                    <div style={{ display: 'flex', gap: 4 }}>
                                      <input
                                        inputMode="decimal"
                                        placeholder="0,89"
                                        style={{ width: 80 }}
                                        value={offerPrice[key] || ''}
                                        onChange={e =>
                                          setOfferPrice(o => ({ ...o, [key]: e.target.value }))
                                        }
                                        onKeyDown={e => {
                                          if (e.key === 'Enter') {
                                            e.preventDefault();
                                            savePrice(p, shop);
                                          }
                                        }}
                                      />
                                      <button
                                        type="button"
                                        className="secondary"
                                        title="Preis speichern"
                                        disabled={!typed}
                                        onClick={() => savePrice(p, shop)}
                                      >
                                        <Check size={15}/>
                                      </button>
                                      <button
                                        type="button"
                                        className="secondary"
                                        title="Gekauft: Ausgabe erfassen und zum Vorrat hinzufügen (letzter Preis)"
                                        disabled={!last}
                                        onClick={() => buyProduct(p, shop, last)}
                                      >
                                        <ShoppingCart size={15}/>
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Preisverlauf */}
                    {openHistory[p.id] && (
                      <div style={{ marginTop: 12, overflowX: 'auto' }}>
                        <h3 style={{ margin: '0 0 6px' }}>Preisverlauf</h3>

                        {!history.length && (
                          <p className="muted">
                            Noch keine Preise gespeichert. Trage rechts einen Preis ein
                            und bestätige mit ✓ oder Enter.
                          </p>
                        )}

                        {history.length > 0 && (
                          <table className="price-table">
                            <thead>
                              <tr>
                                <th>Datum</th>
                                <th>Supermarkt</th>
                                <th>Preis</th>
                                <th>Grundpreis</th>
                                <th>Bewertung</th>
                                <th></th>
                              </tr>
                            </thead>
                            <tbody>
                              {history.map((h, i) => {
                                const size = h.size || p.packSize || 1;
                                const v = verdictFor(p, h.price, size);
                                return (
                                  <tr key={i}>
                                    <td>{fmtDate(h.date)}</td>
                                    <td>{h.shop || '–'}</td>
                                    <td>{euro(h.price)}</td>
                                    <td>{fmtUnitPrice(h.price, size, p.unit)}</td>
                                    <td>
                                      <span style={badgeStyle(
                                        v.kind === 'good' ? 'info' : v.kind === 'mid' ? 'warn' : 'bad'
                                      )}>
                                        {v.label}
                                      </span>
                                    </td>
                                    <td>
                                      <button
                                        type="button"
                                        className="icon-btn"
                                        title="Eintrag löschen"
                                        onClick={() => deletePrice(p, h)}
                                      >
                                        <Trash2 size={14}/>
                                      </button>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}

        {/* AUSGABEN */}
        {tab === 'spending' && (
          <>
            <div className="page-title">
              <div>
                <p className="eyebrow">BUDGET</p>
                <h1>Ausgaben und Ersparnis</h1>
                <p>
                  Erfasst werden Einkäufe über „Gekauft“ in der Preistabelle
                  (mit Ersparnis gegenüber dem üblichen Preis) oder als freier Betrag.
                </p>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
              <button type="button" className="secondary" onClick={() => setSpendMonth(shiftMonth(spendMonth, -1))}>‹</button>
              <b style={{ minWidth: 140, textAlign: 'center' }}>{monthLabel(spendMonth)}</b>
              <button type="button" className="secondary" onClick={() => setSpendMonth(shiftMonth(spendMonth, 1))}>›</button>
            </div>

            <div className="stats">
              <div className="stat">
                <span>Ausgaben</span>
                <b>{euro(spendTotal)}</b>
                <small>{monthPurchases.length} Einkäufe</small>
              </div>
              <div className="stat">
                <span>Ersparnis</span>
                <b style={{ color: '#2e7d32' }}>{euro(saveTotal)}</b>
                <small>gegenüber dem üblichen Preis</small>
              </div>
            </div>

            <section className="card" style={{ marginBottom: 16 }}>
              <h2>Letzte 6 Monate</h2>
              <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, height: 130 }}>
                {last6.map(mm => (
                  <div key={mm.ym} style={{ flex: 1, textAlign: 'center' }}>
                    <small style={{ display: 'block' }}>{mm.total ? euro(mm.total) : ''}</small>
                    <div
                      title={
                        Object.entries(mm.byShop)
                          .map(([sh, v]) => `${sh}: ${euro(v)}`)
                          .join('\n') || '–'
                      }
                      style={{
                        height: Math.max(3, (mm.total / maxMonth) * 80),
                        borderRadius: 6,
                        overflow: 'hidden',
                        display: 'flex',
                        flexDirection: 'column-reverse',
                        background: '#e6e8e0',
                        outline: mm.ym === spendMonth ? '2px solid #2f6f4f' : 'none',
                        outlineOffset: 2
                      }}
                    >
                      {shopKeys(mm.byShop).map(sh => (
                        <div
                          key={sh}
                          style={{ flex: mm.byShop[sh], background: shopColor(sh) }}
                        />
                      ))}
                    </div>
                    <small>{monthShort(mm.ym)}</small>
                  </div>
                ))}
              </div>

              {legendShops.length > 0 && (
                <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 8 }}>
                  {legendShops.map(sh => (
                    <small key={sh} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      <span
                        style={{
                          width: 12, height: 12, borderRadius: 3,
                          display: 'inline-block', background: shopColor(sh)
                        }}
                      />
                      {sh}
                    </small>
                  ))}
                </div>
              )}

              {spendByShop.length > 0 && (
                <div style={{ marginTop: 12 }}>
                  <b style={{ fontSize: 14 }}>Nach Supermarkt</b>
                  {spendByShop.map(([shop, total]) => (
                    <div key={shop} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0' }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span
                          style={{
                            width: 12, height: 12, borderRadius: 3,
                            display: 'inline-block', background: shopColor(shop)
                          }}
                        />
                        {shop}
                      </span>
                      <span>{euro(total)}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <form className="form-card card" onSubmit={addPurchaseFree}>
              <h2><Plus size={18}/> Einkauf erfassen</h2>

              <div className="form-grid">
                <label>
                  Datum
                  <input
                    type="date"
                    value={purchaseForm.date}
                    onChange={e => setPurchaseForm({ ...purchaseForm, date: e.target.value })}
                  />
                </label>

                <label>
                  Supermarkt
                  <select
                    value={purchaseForm.shop}
                    onChange={e => setPurchaseForm({ ...purchaseForm, shop: e.target.value })}
                  >
                    {PURCHASE_SHOPS.map(sh => <option key={sh}>{sh}</option>)}
                  </select>
                </label>

                <label>
                  Betrag (€)
                  <input
                    inputMode="decimal"
                    placeholder="z. B. 54,30"
                    value={purchaseForm.amount}
                    onChange={e => setPurchaseForm({ ...purchaseForm, amount: e.target.value })}
                  />
                </label>

                <label>
                  Notiz
                  <input
                    placeholder="z. B. Wocheneinkauf"
                    value={purchaseForm.note}
                    onChange={e => setPurchaseForm({ ...purchaseForm, note: e.target.value })}
                  />
                </label>
              </div>

              <button className="primary">
                <Plus size={16}/> Einkauf speichern
              </button>
            </form>

            <div className="list-head">
              <h2>Einkäufe im {monthLabel(spendMonth)} ({monthPurchases.length})</h2>
            </div>

            {!monthPurchases.length && (
              <p className="muted">In diesem Monat wurde noch nichts erfasst.</p>
            )}

            {monthPurchases.map(x => (
              <div
                className="item-row card"
                key={x.id}
                style={{ borderLeft: '6px solid ' + shopColor(x.shop) }}
              >
                <div className="item-main">
                  <Wallet/>
                  <div>
                    <b>{x.qty > 1 ? `${x.qty}× ` : ''}{x.name}</b>
                    <small>
                      {fmtDate(x.date)} · {x.shop}
                      {x.saving > 0 && (
                        <span style={badgeStyle('info')}>spart {euro(x.saving)}</span>
                      )}
                    </small>
                  </div>
                </div>

                <div className="portion">
                  <b>{euro(x.price * x.qty)}</b>
                </div>

                <button
                  className="danger-icon"
                  title="Löschen"
                  onClick={() => update(d => {
                    d.purchases = d.purchases.filter(p => p.id !== x.id);
                  })}
                >
                  <Trash2 size={16}/>
                </button>
              </div>
            ))}
          </>
        )}

        {/* EINKAUFSLISTE */}
        {tab === 'shopping' && (
          <>
            <div className="page-title">
              <div>
                <p className="eyebrow">PLANUNG</p>
                <h1>Einkaufsliste</h1>
                <p>
                  Gemeinsame Liste, damit nichts doppelt gekauft wird.
                  Wird automatisch aus den Rezepten der Woche und den Mindestbeständen befüllt.
                </p>
              </div>
            </div>

            <form className="shopping-add" onSubmit={addShopping}>
              <input
                placeholder="Produkt hinzufügen…"
                value={shoppingName}
                disabled={mutationBusy}
                onChange={e => setShoppingName(e.target.value)}
              />

              <button
                className="primary"
                disabled={mutationBusy}
              >
                <Plus size={17}/>
                {mutationBusy ? 'Wird gespeichert…' : 'Hinzufügen'}
              </button>
            </form>

            {doneCount > 0 && (
              <div style={{ margin: '8px 0 12px' }}>
                <button type="button" className="secondary" onClick={clearDone}>
                  <Trash2 size={15}/> Erledigtes aufräumen ({doneCount})
                </button>
              </div>
            )}

            {data.shopping.map(x => {
              if (isEditing('shopping', x.id)) {
                return (
                  <EditForm
                    key={x.id}
                    fields={SHOPPING_FIELDS}
                    initial={x}
                    onCancel={cancelEdit}
                    onSave={f => saveShopping(x.id, f)}
                  />
                );
              }

              return (
                <div
                  className={'item-row card ' + (x.done ? 'completed' : '')}
                  key={x.id}
                >
                  <button className="check" onClick={() => toggleShopping(x.id)}>
                    {x.done ? <Check size={17}/> : null}
                  </button>

                  <div className="item-main">
                    <div>
                      <b>{x.qty > 1 ? `${x.qty}× ` : ''}{x.name}</b>
                      <small>
                        {x.done ? 'Gekauft' : 'Offen'}
                        {x.auto && (
                          <span style={badgeStyle('info')}>{x.note || 'automatisch'}</span>
                        )}
                      </small>
                    </div>
                  </div>

                  {!x.auto && !x.done && (
                    <div className="actions">
                      <button title="Weniger" onClick={() => changeQty(x.id, -1)}>
                        <Minus size={16}/>
                      </button>
                      <button title="Mehr" onClick={() => changeQty(x.id, 1)}>
                        <Plus size={16}/>
                      </button>
                      <button title="Bearbeiten" onClick={() => startEdit('shopping', x.id)}>
                        <Pencil size={16}/>
                      </button>
                    </div>
                  )}

                  <button
                    className="danger-icon"
                    title="Löschen"
                    onClick={() => update(d => {
                      d.shopping = d.shopping.filter(s => s.id !== x.id);
                    })}
                  >
                    <Trash2 size={16}/>
                  </button>
                </div>
              );
            })}
          </>
        )}

        </fieldset>
      </main>

      <footer>
        <span>
          {supabase
            ? household
              ? 'Haushalt: ' + household.name
              : 'Konto verbunden'
            : 'Änderungen werden in diesem Browser gespeichert'}
        </span>

        <div>
          {!supabase && (
            <button className="link" onClick={resetDemo}>
              Ausgangsdaten wiederherstellen
            </button>
          )}

          {household && (
            <span className="invite">
              Einladungscode: <b>{household.join_code}</b>
            </span>
          )}
        </div>
      </footer>

      {pickerDay && (
        <PlanPicker
          key={pickerDay}
          day={pickerDay}
          current={planByDate[pickerDay]}
          saving={mutationBusy || planBusy}
          message={message}
          meals={data.freezerMeals}
          availableOf={m => m.portions - reservedFor(m.id, pickerDay)}
          fileUrls={fileUrls}
          expiring={expiring}
          onSave={(mealId, p) => savePlan(pickerDay, mealId, p, () => setPickerDay(null))}
          onRemove={() => removePlan(pickerDay, () => setPickerDay(null))}
          onClose={() => setPickerDay(null)}
        />
      )}

      {cookPicker && (
        <CookPicker
          key={cookPicker}
          slot={cookPicker}
          current={cookBySlot[cookPicker]}
          message={message}
          saving={mutationBusy || planBusy || mealBusy}
          meals={data.freezerMeals}
          stock={data.stock}
          fileUrls={fileUrls}
          onPick={id => setCook(cookPicker, id, () => setCookPicker(null))}
          onCreate={createRecipe}
          onClose={() => setCookPicker(null)}
        />
      )}

      {scanTarget && (
        <BarcodeScanner
          onDetect={handleScan}
          onClose={() => {
            // Scanner abgebrochen -> Formular zum manuellen Eintragen anbieten
            if (scanTarget === 'stock') {
              setStockForm(f => ({ ...f, location: effCat }));
              setShowStockForm(true);
            }
            setScanTarget(null);
          }}
        />
      )}

    </div>
  );
}

export default App;

// Nur für Tests: reine Logik ohne React (siehe tests/unit).
// Hinweis: Langfristig besser in src/lib/ auslagern (siehe docs/CODE_REVIEW.md).
export const __internals = {
  normalize, groupLog, parseIngredients, computeNeeds, syncAutoShopping,
  resolveStock, expiryInfo, ageKey, fmtUnitPrice, addDays, shiftMonth,
  localDay, defaultCategories, cleanIngs, num, parsePrice, euro, emptyData, demoData
};
