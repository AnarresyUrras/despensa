import React, { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from './services/supabaseClient.js';
import { useAuthSession } from './features/auth/useAuthSession.js';
import { useLogout } from './features/auth/useLogout.js';
import { useHousehold } from './features/household/useHousehold.js';
import {
  Archive, Snowflake, Tags, ShoppingCart, LayoutDashboard, Search, Cloud, CloudOff,
  LogOut, RefreshCw, Package,
  History, Wallet
} from 'lucide-react';
import demo from '../data/demo-data.json';
import { usePersistence } from './features/sync/usePersistence.js';
import { createWriteCoordinator } from './features/sync/writeCoordinator.js';
import { createFileStorage } from './features/sync/fileStorage.js';
import { useSignedFileUrls } from './features/sync/useSignedFileUrls.js';
import { completeMealPlan, planCompletionRows, readPlanCompletion } from './services/mealPlanOperations.js';
import { useCloudSync } from './features/sync/useCloudSync.js';
import { inventoryEditPayload } from './services/inventoryWorkflows.js';

import { LOC_PANTRY, LOC_FRIDGE, LOC_FREEZER, LOC_FREEZER_BIG, LOC_FREEZER_SMALL } from './constants/locations.js';
import { STOCK_UNITS, CATALOG_UNITS } from './constants/units.js';
import { SHOPS } from './constants/shops.js';
import { PLAN_DAYS, DEFAULT_PORTIONS } from './constants/mealPlanning.js';
import { today, daysUntil, fmtDate, addDays, localDay, shiftMonth } from './utils/dates.js';
import { num } from './utils/numbers.js';
import { euro, parsePrice, fmtUnitPrice } from './utils/prices.js';
import { ageKey, expiryInfo } from './utils/expiry.js';
import { shopKeys } from './utils/shops.js';

import { ShoppingView } from './features/shopping/ShoppingView.jsx';
import { OffersView } from './features/catalog/OffersView.jsx';
import { InventoryView } from './features/inventory/InventoryView.jsx';
import { FreezerView } from './features/freezer/FreezerView.jsx';
import { DashboardView } from './features/dashboard/DashboardView.jsx';
import { SpendingView } from './features/spending/SpendingView.jsx';
import { CookPicker } from './features/meal-planning/CookPicker.jsx';
import { PlanPicker } from './features/meal-planning/PlanPicker.jsx';
import { BarcodeScanner } from './features/inventory/BarcodeScanner.jsx';
import { normName } from './utils/names.js';
import { parseIngredients } from './features/recipes/ingredientParsing.js';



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

const cleanIngs = list =>
  (list || [])
    .filter(i => i.stockId || i.name)
    .map(i => ({
      stockId: i.stockId,
      name: i.name,
      qty: Math.max(1, Math.round(num(i.qty)) || 1)
    }));

/* ---------- App ---------- */

function App() {
  const [tab, setTab] = useState('home');
  const [freezerView, setFreezerView] = useState('stock'); // 'stock' | 'log'
  const [stockView, setStockView] = useState('stock');     // 'stock' | 'log'

  const [message, setMessage] = useState('');

  const {
    data,
    dataRef,
    cacheKeyRef,
    cacheWarning,
    setCacheWarning,
    commit
  } = usePersistence({
    client: supabase,
    emptyData,
    demoData,
    normalize,
    setMessage
  });

  const queueRef = useRef(Promise.resolve());
  const mutationRef = useRef(null);
  const retryFormsRef = useRef(new Map());
  const pendingAdjustmentRef = useRef(null);
  const adjustmentReadRef = useRef(null);
  const pendingPlansRef = useRef(new Set());
  const fileActionRef = useRef(null);
  const fileDraftsRef = useRef(new Map());
  const processingRef = useRef(false);



  const [mutationBusy, setMutationBusy] = useState(false);
  const [adjustmentPending, setAdjustmentPending] = useState(false);
  const [planBusy, setPlanBusy] = useState(false);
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
  const [mealBusy, setMealBusy] = useState(false);
  const [editPhotoFile, setEditPhotoFile] = useState(null);
  const [editPhotoRemove, setEditPhotoRemove] = useState(false);
  const [editPdfFile, setEditPdfFile] = useState(null);
  const [editPdfRemove, setEditPdfRemove] = useState(false);

  /* ----- Zustand + Synchronisierung ----- */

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

  function cleanupAuthSession() {
    sessionEpochRef.current += 1;
    loadEpochRef.current += 1;

    cacheKeyRef.current = null;
    activeUserRef.current = null;
    hidRef.current = null;
    readyRef.current = false;

    removeRealtimeChannel();
  }

  const {
    session, setSession, authMode, setAuthMode, email, setEmail, password, setPassword,
    activeUserRef, sessionEpochRef, sessionVersion, setSessionVersion, isCurrentSession, auth
  } = useAuthSession({
    setBusy, setMessage, onSessionReset: resetSessionState, onSessionCleanup: cleanupAuthSession
  });

  const {
    hidRef,
    loadEpochRef,
    readyRef,
    cloudReady,
    setCloudReady,
    cloudLoading,
    setCloudLoading,
    captureScope,
    isCurrentScope,
    removeRealtimeChannel,
    loadCloud
  } = useCloudSync({
    activeUserRef,
    sessionEpochRef,
    isCurrentSession,
    cacheKeyRef,
    dataRef,
    adjustmentReadRef,
    resetHouseholdUi,
    setMessage,
    commit,
    normalize,
    emptyData,
    defaultCategories,
    toRows,
    fromRows,
    KINDS,
    KEY_BY_KIND,
    CLIENT_ID
  });

  const userName = session?.user?.email?.split('@')[0] || '';

  const {
    household, setHousehold, houseName, setHouseName, joinCode, setJoinCode,
    membershipRequestRef, createHome, joinHome
  } = useHousehold({
    userId: session?.user?.id, sessionVersion, activeUserRef, sessionEpochRef,
    setBusy, setMessage, loadCloud,
    isHouseholdChangeBlocked: () => mutationRef.current || fileActionRef.current || logoutPendingRef.current
  });

  const { fileUrls, setFileUrls } = useSignedFileUrls({
    supabase,
    freezerMeals: data.freezerMeals,
    household,
    cloudReady,
    captureScope,
    isCurrentScope
  });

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

  const { logout, logoutPendingRef } = useLogout({
    activeUserRef, sessionEpochRef, isCurrentSession, queueRef, fileActionRef, processingRef,
    hasPendingDrafts: () => (
      pendingAdjustmentRef.current || retryFormsRef.current.size || fileDraftsRef.current.size ||
        stockForm.name.trim() || mealForm.name.trim() || catalogForm.name.trim() ||
        shoppingName.trim() || purchaseForm.amount.trim() || purchaseForm.note.trim() || editing || cookPicker || pickerDay
    ),
    resetSessionState, setSession, setBusy, setMessage
  });

  const {
    formRetry,
    applyConfirmed,
    update,
    adjustInventory,
    runInventoryWorkflow,
    retryInventoryAdjustment
  } = createWriteCoordinator({
    supabase,
    dataRef,
    queueRef,
    mutationRef,
    retryFormsRef,
    pendingAdjustmentRef,
    adjustmentReadRef,
    fileActionRef,
    processingRef,
    logoutPendingRef,
    setMutationBusy,
    setAdjustmentPending,
    setMessage,
    captureScope,
    isCurrentScope,
    commit,
    normalize,
    syncAutoShopping,
    KINDS,
    KEY_BY_KIND,
    CLIENT_ID
  });

  function resetDemo() {
  if (confirm('Ausgangsdaten wiederherstellen? Lokale Änderungen gehen verloren.')) {
    commit(demoData());
  }
}

  /* ----- Dateien (Rezeptfoto / PDF) ----- */

  const {
    beginFileAction,
    currentFileAction,
    finishFileAction,
    getFileDraft,
    prepareFiles
  } = createFileStorage({
    supabase,
    household,
    captureScope,
    isCurrentScope,
    fileActionRef,
    fileDraftsRef,
    mutationRef,
    pendingAdjustmentRef,
    logoutPendingRef,
    processingRef,
    retryFormsRef,
    setMealBusy,
    setMessage
  });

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

  const recookMeal = x => {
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
  };

  const deleteMeal = x => {
    if (!confirm(`„${x.name}“ endgültig löschen? Leere Gerichte bleiben sonst als Vorlage erhalten (inkl. Rezept).`)) return;
    // Stored attachments are retained for verified cleanup.
    if (supabase) return runInventoryWorkflow('delete_inventory_item', inventoryEditPayload('meal', x));
    update(d => {
      const m = d.freezerMeals.find(m => m.id === x.id);
      if (m) logMove(d, m, 'out', m.portions, 'Gericht gelöscht', 'freezer');
      d.freezerMeals = d.freezerMeals.filter(m => m.id !== x.id);
    });
  };

  const editRecipeIngredients = mealId => {
    setMealStatus('all');
    setMealCat('');
    setSearch('');
    setFreezerView('stock');
    setTab('freezer');
    startEdit('meal', mealId);
  };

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
          <DashboardView
            stockCount={data.stock.length} totalStockUnits={totalStockUnits} lowCount={lowCount}
            totalPortions={totalPortions} availableMealCount={data.freezerMeals.filter(m => m.portions > 0).length} mealCount={data.freezerMeals.length}
            catalogCount={data.catalog.length} shopping={data.shopping} expiring={expiring}
            days={days} planByDate={planByDate} meals={data.freezerMeals}
            fileUrls={fileUrls} fillPlan={fillPlan} setPickerDay={setPickerDay}
            removePlan={removePlan} cookBySlot={cookBySlot} resolveIngredientStock={ing => resolveStock(data.stock, ing)}
            needs={needs} editRecipeIngredients={editRecipeIngredients} cookDone={cookDone}
            setCookPicker={setCookPicker} removeCook={removeCook}
          />
        )}

        {/* VORRAT */}
        {tab === 'stock' && (
          <InventoryView
            stockView={stockView} viewControl={viewSwitch(stockView, setStockView, stockLogAll.length)}
            onScan={() => setScanTarget('stock')} showStockForm={showStockForm} setShowStockForm={setShowStockForm}
            effCat={effCat} setStockCat={setStockCat} catNames={catNames}
            scanned={scanned} saveScanned={saveScanned} scanQty={scanQty} setScanQty={setScanQty} setScanned={setScanned}
            stockForm={stockForm} setStockForm={setStockForm} addStock={addStock}
            stockCount={data.stock.length} searchBox={searchBox} addCategory={addCategory}
            stockGroups={stockGroups} deleteCategory={deleteCategory}
            isEditing={id => isEditing('stock', id)} fields={stockFields(catNames)}
            cancelEdit={cancelEdit} saveStock={saveStock} consumeStock={consumeStock}
            startEdit={id => startEdit('stock', id)} deleteStock={deleteStock} stockLog={stockLog}
          />
        )}

        {/* GEFRIERSCHRANK */}
        {tab === 'freezer' && (
          <FreezerView
            totalPortions={totalPortions} freezerView={freezerView} viewControl={viewSwitch(freezerView, setFreezerView, freezerLogAll.length)}
            showMealForm={showMealForm} setShowMealForm={setShowMealForm} addMeal={addMeal}
            mealForm={mealForm} setMealForm={setMealForm} mealFileKey={mealFileKey}
            setMealPhotoFile={setMealPhotoFile} setMealPdfFile={setMealPdfFile} stock={data.stock}
            mealIngredients={mealIngredients} setMealIngredients={setMealIngredients} mealPhotoPreview={mealPhotoPreview}
            setMealFileKey={setMealFileKey} mealBusy={mealBusy} meals={data.freezerMeals}
            searchBox={searchBox} mealStatus={mealStatus} setMealStatus={setMealStatus}
            mealCat={mealCat} setMealCat={setMealCat} mealSort={mealSort}
            setMealSort={setMealSort} mealsView={mealsView} isEditing={id => isEditing('meal', id)}
            cancelEdit={cancelEdit} saveMeal={saveMeal} editPhotoFile={editPhotoFile}
            setEditPhotoFile={setEditPhotoFile} editPhotoRemove={editPhotoRemove} setEditPhotoRemove={setEditPhotoRemove}
            editPdfFile={editPdfFile} setEditPdfFile={setEditPdfFile} editPdfRemove={editPdfRemove}
            setEditPdfRemove={setEditPdfRemove} editIngredients={editIngredients} setEditIngredients={setEditIngredients}
            fileUrls={fileUrls} openRecipes={openRecipes} setOpenRecipes={setOpenRecipes}
            plannedByMeal={plannedByMeal} recookMeal={recookMeal} takeMeal={takeMeal}
            addMealPortion={addMealPortion} startEdit={id => startEdit('meal', id)} deleteMeal={deleteMeal}
            freezerLog={freezerLog}
          />
        )}

        {/* ANGEBOTE */}
        {tab === 'offers' && (
          <OffersView
            catalogForm={catalogForm} setCatalogForm={setCatalogForm} catNames={catNames}
            addCatalog={addCatalog} onScan={() => setScanTarget('catalog')}
            catalogCount={data.catalog.length} searchBox={searchBox} catalogView={catalogView}
            isEditing={id => isEditing('catalog', id)} fields={catalogFields(catNames)}
            cancelEdit={cancelEdit} saveCatalog={saveCatalog}
            shopsOf={shopsOf} lastPrice={lastPrice} offerStock={offerStock} addToStock={addToStock}
            openHistory={openHistory} setOpenHistory={setOpenHistory}
            startEdit={id => startEdit('catalog', id)}
            deleteCatalog={p => {
              if (!confirm(`„${p.name}“ aus der Beobachtung entfernen?`)) return;
              update(d => {
                d.catalog = d.catalog.filter(x => x.id !== p.id);
              });
            }}
            verdictFor={verdictFor} offerPrice={offerPrice} setOfferPrice={setOfferPrice}
            savePrice={savePrice} buyProduct={buyProduct} deletePrice={deletePrice}
          />
        )}

        {/* AUSGABEN */}
        {tab === 'spending' && (
          <SpendingView
            spendMonth={spendMonth} setSpendMonth={setSpendMonth}
            spendTotal={spendTotal} saveTotal={saveTotal} monthPurchases={monthPurchases}
            last6={last6} maxMonth={maxMonth} legendShops={legendShops} spendByShop={spendByShop}
            purchaseForm={purchaseForm} setPurchaseForm={setPurchaseForm}
            addPurchaseFree={addPurchaseFree}
            deletePurchase={id => update(d => {
              d.purchases = d.purchases.filter(p => p.id !== id);
            })}
          />
        )}

        {/* EINKAUFSLISTE */}
        {tab === 'shopping' && (
          <ShoppingView
            items={data.shopping} shoppingName={shoppingName} setShoppingName={setShoppingName}
            mutationBusy={mutationBusy} addShopping={addShopping} doneCount={doneCount}
            clearDone={clearDone} isEditing={id => isEditing('shopping', id)}
            fields={SHOPPING_FIELDS} cancelEdit={cancelEdit} saveShopping={saveShopping}
            toggleShopping={toggleShopping} changeQty={changeQty}
            startEdit={id => startEdit('shopping', id)}
            deleteItem={id => update(d => {
              d.shopping = d.shopping.filter(s => s.id !== id);
            })}
          />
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

// Compatibility exports for remaining App-level tests. New utility tests import their modules directly.
export const __internals = {
  normalize, groupLog, parseIngredients, computeNeeds, syncAutoShopping,
  resolveStock, expiryInfo, ageKey, fmtUnitPrice, addDays, shiftMonth,
  localDay, defaultCategories, cleanIngs, num, parsePrice, euro, emptyData, demoData
};
