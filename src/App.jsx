import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@supabase/supabase-js';
import {
  Archive, Snowflake, Tags, ShoppingCart, LayoutDashboard,
  Plus, Search, Minus, Trash2, Check, Cloud, CloudOff,
  LogOut, RefreshCw, Package, AlertTriangle, ArrowDownToLine,
  ArrowUpFromLine, History, Pencil, X, ScanLine, ExternalLink, Clock
} from 'lucide-react';
import initial from '../data/initial-data.json';

const URL = import.meta.env.VITE_SUPABASE_URL;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const supabase = URL && KEY ? createClient(URL, KEY) : null;

const LOCAL_KEY = 'vorratsmanager-v1';
const BUCKET = 'household-files';

/* ---------- Konstanten (Deutsch) ---------- */
const LOC_PANTRY = 'Speisekammer';
const LOC_FRIDGE = 'Kühlschrank';
const LOC_FREEZER = 'Gefrierschrank';
const LOC_FREEZER_BIG = 'Großer Gefrierschrank';
const LOC_FREEZER_SMALL = 'Kleiner Gefrierschrank';

const STOCK_LOCATIONS = [LOC_PANTRY, LOC_FREEZER, LOC_FRIDGE];
const MEAL_LOCATIONS = [LOC_FREEZER_BIG, LOC_FREEZER_SMALL];
const CATALOG_LOCATIONS = [LOC_PANTRY, LOC_FREEZER];
const STOCK_UNITS = ['Packungen', 'Dosen', 'Gläser', 'Beutel', 'Stück', 'Kartons'];
const CATALOG_UNITS = ['g', 'ml', 'Stk'];
const MEAL_CATS = [
  'Suppe', 'Eintopf', 'Fleisch', 'Fisch', 'Vegetarisch',
  'Sauce', 'Brot & Gebäck', 'Dessert', 'Sonstiges'
];

/* Felder für die generischen Bearbeitungsformulare */
const STOCK_FIELDS = [
  ['name', 'Produkt', 'text'],
  ['location', 'Lagerort', 'select', STOCK_LOCATIONS],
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
  ['portions', 'Portionen', 'number'],
  ['location', 'Lagerort', 'select', MEAL_LOCATIONS],
  ['box', 'Box', 'text'],
  ['category', 'Kategorie', 'select', ['', ...MEAL_CATS]],
  ['recipeUrl', 'Rezept-Link', 'text'],
  ['recipeText', 'Rezepttext / Notizen', 'textarea']
];
const CATALOG_FIELDS = [
  ['name', 'Name', 'text'],
  ['packSize', 'Packungsgröße', 'number'],
  ['unit', 'Einheit', 'select', CATALOG_UNITS],
  ['usualPrice', 'Üblicher Preis (€)', 'number'],
  ['bestPrice', 'Bester Preis (€)', 'number'],
  ['targetPrice', 'Zielpreis (€)', 'number'],
  ['defaultLocation', 'Üblicher Lagerort', 'select', CATALOG_LOCATIONS]
];
const SHOPPING_FIELDS = [
  ['name', 'Produkt', 'text'],
  ['qty', 'Menge', 'number']
];

/* Migration: alte spanische Werte in bestehenden Daten -> Deutsch */
const MIGRATE = {
  Despensa: LOC_PANTRY,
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
  shopping: 'shopping'
};
const KEY_BY_KIND = Object.fromEntries(
  Object.entries(KINDS).map(([k, v]) => [v, k])
);
const CLIENT_ID = crypto.randomUUID(); // um eigene Realtime-Echos zu ignorieren

const withId = x => ({ ...x, id: x.id || crypto.randomUUID() });

const normalize = (d = {}) => ({
  stock: (d.stock || []).map(s => ({
    min: 0, ean: '', notes: '', photoPath: '',
    ...withId(s),
    location: tr(s.location),
    unit: tr(s.unit)
  })),
  freezerMeals: (d.freezerMeals || []).map(m => ({
    category: '', box: '', recipeUrl: '', recipeText: '',
    ...withId(m),
    location: tr(m.location)
  })),
  catalog: (d.catalog || []).map(c => ({
    priceHistory: [], ean: '',
    ...withId(c),
    unit: tr(c.unit),
    defaultLocation: tr(c.defaultLocation)
  })),
  shopping: (d.shopping || []).map(x => ({ qty: 1, ...withId(x) })),
  freezerLog: (d.freezerLog || [])
    .map(x => ({ scope: 'freezer', ...withId(x) }))
    .sort((a, b) => String(b.ts).localeCompare(String(a.ts)))
});

const emptyData = () => normalize(structuredClone(initial));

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
  const d = { stock: [], freezerMeals: [], freezerLog: [], catalog: [], shopping: [] };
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
  photoPath: '',
  min: 0,
  ean: ''
});

/* Automatische Einkaufsliste bei Unterschreiten des Mindestbestands.
   Einträge haben eine feste ID (auto:<stockId>), damit zwei Geräte keine Duplikate erzeugen. */
function syncAutoShopping(d) {
  const stockIds = new Set(d.stock.map(s => s.id));
  for (const s of d.stock) {
    const min = Number(s.min) || 0;
    const total = Number(s.closed || 0) + Number(s.opened || 0);
    const id = 'auto:' + s.id;
    const item = d.shopping.find(x => x.id === id);

    if (min > 0 && total < min) {
      const need = min - total;
      if (item) {
        item.done = false;
        item.qty = need;
        item.name = s.name;
      } else {
        d.shopping.push({
          id, name: s.name, done: false, qty: need, stockId: s.id, auto: true
        });
      }
    } else if (item && !item.done) {
      d.shopping = d.shopping.filter(x => x.id !== id);
    }
  }
  d.shopping = d.shopping.filter(
    x => !(x.auto && !x.done && !stockIds.has(x.stockId))
  );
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
    const brand = (p.brands || '').split(',')[0].trim();
    const unit = p.product_quantity_unit;
    return {
      name: brand && base && !base.toLowerCase().includes(brand.toLowerCase())
        ? `${base} (${brand})`
        : base,
      size: Number(p.product_quantity) || '',
      unit: unit === 'g' || unit === 'ml' ? unit : 'Stk'
    };
  } catch {
    return null;
  }
}

const photoError = f => {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) {
    return 'Ungültiges Format. Bitte JPG, PNG oder WebP verwenden.';
  }
  if (f.size > 10 * 1024 * 1024) {
    return 'Das Foto darf höchstens 10 MB groß sein.';
  }
  return '';
};

/* ---------- Kleine Komponenten ---------- */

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
            {fmtDateTime(x.ts)} · {x.location}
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
    try {
      const saved = JSON.parse(localStorage.getItem(LOCAL_KEY));
      return saved ? normalize(saved) : emptyData();
    } catch {
      return emptyData();
    }
  });

  // Quelle der Wahrheit für Änderungen (vermeidet veraltete State-Closures)
  const dataRef = useRef(null);
  if (dataRef.current === null) dataRef.current = data;
  const hidRef = useRef(null);
  const readyRef = useRef(false);
  const queueRef = useRef(Promise.resolve());

  const [session, setSession] = useState(null);
  const [household, setHousehold] = useState(null);
  const [cloudReady, setCloudReady] = useState(false);

  const [authMode, setAuthMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [houseName, setHouseName] = useState('Unser Zuhause');
  const [joinCode, setJoinCode] = useState('');

  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');

  const [stockForm, setStockForm] = useState({
    name: '', location: LOC_PANTRY, closed: '1', opened: '0',
    unit: 'Packungen', expiry: '', min: '0', ean: ''
  });

  const [mealForm, setMealForm] = useState({
    name: '', date: today(), portions: '1', location: LOC_FREEZER_BIG,
    box: '', category: '', recipeUrl: '', recipeText: ''
  });
  const [mealSort, setMealSort] = useState('age');
  const [mealCat, setMealCat] = useState('');
  const [openRecipes, setOpenRecipes] = useState({});

  const [offerPrice, setOfferPrice] = useState({});
  const [offerSize, setOfferSize] = useState({});
  const [offerShop, setOfferShop] = useState({});
  const [shoppingName, setShoppingName] = useState('');

  const [catalogForm, setCatalogForm] = useState({
    name: '', size: '', unit: 'g', usual: '', target: '',
    location: LOC_PANTRY, ean: ''
  });

  const [editing, setEditing] = useState(null); // { kind, id }
  const [scanTarget, setScanTarget] = useState(null); // 'stock' | 'catalog'

  // Fotos
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const [photoUrls, setPhotoUrls] = useState({}); // photoPath -> signed URL
  const [photoTick, setPhotoTick] = useState(0);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [editPhotoFile, setEditPhotoFile] = useState(null);
  const [editPhotoRemove, setEditPhotoRemove] = useState(false);

  const userName = session?.user?.email?.split('@')[0] || '';

  /* ----- Zustand + Synchronisierung ----- */

  function commit(next) {
    dataRef.current = next;
    setData(next);
  }

  // Nur geänderte / neue / gelöschte Einträge an Supabase senden (zeilenweise)
  function syncDiff(prev, next) {
    if (!supabase || !hidRef.current || !readyRef.current) return;

    const hid = hidRef.current;
    const now = new Date().toISOString();
    const upserts = [];
    const deletes = [];

    for (const [key, kind] of Object.entries(KINDS)) {
      const before = new Map(prev[key].map(x => [x.id, x]));
      const after = new Set();

      for (const x of next[key]) {
        after.add(x.id);
        const b = before.get(x.id);
        if (!b || JSON.stringify(b) !== JSON.stringify(x)) {
          upserts.push({
            household_id: hid, id: x.id, kind, data: x,
            client: CLIENT_ID, updated_at: now
          });
        }
      }
      for (const id of before.keys()) {
        if (!after.has(id)) deletes.push(id);
      }
    }

    if (!upserts.length && !deletes.length) return;

    // Schreibvorgänge strikt nacheinander, damit alte Werte neuere nicht überschreiben
    queueRef.current = queueRef.current.then(async () => {
      try {
        if (upserts.length) {
          const { error } = await supabase
            .from('household_items')
            .upsert(upserts, { onConflict: 'household_id,id' });
          if (error) throw error;
        }
        if (deletes.length) {
          const { error } = await supabase
            .from('household_items')
            .delete()
            .eq('household_id', hid)
            .in('id', deletes);
          if (error) throw error;
        }
      } catch (e) {
        setMessage('Fehler bei der Synchronisierung: ' + (e.message || e));
      }
    });
  }

  function update(mutator) {
    const prev = dataRef.current;
    const next = structuredClone(prev);
    mutator(next);
    syncAutoShopping(next);
    commit(next);
    syncDiff(prev, next);
  }

  function applyRemote(row) {
    if (!row || row.client === CLIENT_ID) return;
    const key = KEY_BY_KIND[row.kind];
    if (!key || !row.data) return;

    const next = structuredClone(dataRef.current);
    const i = next[key].findIndex(x => x.id === row.id);
    if (i >= 0) next[key][i] = row.data;
    else next[key].push(row.data);
    commit(normalize(next));
  }

  function applyRemoteDelete(old) {
    if (!old?.id) return;
    if (old.household_id && old.household_id !== hidRef.current) return;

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
    d.freezerLog.unshift({
      id: crypto.randomUUID(),
      ts: new Date().toISOString(),
      scope,
      type, // 'in' | 'out'
      name: item.name,
      qty,
      unit: scope === 'stock' ? (item.unit || '') : 'Portionen',
      location: item.location,
      note,
      by: userName
    });
    let n = 0;
    d.freezerLog = d.freezerLog.filter(x => x.scope !== scope || ++n <= 500);
  };

  /* ----- Effekte ----- */

  // Lokal speichern
  useEffect(() => {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(data));
  }, [data]);

  // Vorschau des gewählten Fotos
  useEffect(() => {
    if (!photoFile) {
      setPhotoPreview('');
      return;
    }
    const preview = window.URL.createObjectURL(photoFile);
    setPhotoPreview(preview);
    return () => window.URL.revokeObjectURL(preview);
  }, [photoFile]);

  // Authentifizierung
  useEffect(() => {
    if (!supabase) return;

    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s);
      if (!s) {
        setHousehold(null);
        setCloudReady(false);
        readyRef.current = false;
        hidRef.current = null;
      }
    });

    return () => sub.subscription.unsubscribe();
  }, []);

  // Haushalt des Nutzers laden (nur wenn sich der Nutzer ändert, nicht bei Token-Refresh)
  useEffect(() => {
    if (!supabase || !session) return;

    (async () => {
      const { data: mem, error } = await supabase
        .from('household_members')
        .select('household_id, households(id,name,join_code)')
        .eq('user_id', session.user.id)
        .limit(1)
        .maybeSingle();

      if (error) {
        setMessage(error.message);
        return;
      }

      if (mem?.households) {
        setHousehold(mem.households);
        await loadCloud(mem.household_id);
      }
    })();
  }, [session?.user?.id]);

  // Signierte Foto-URLs nur für neue Fotos holen
  useEffect(() => {
    if (!supabase || !household) return;

    const missing = [...new Set(
      data.stock.map(x => x.photoPath).filter(p => p && !photoUrls[p])
    )];
    if (!missing.length) return;

    let active = true;
    (async () => {
      const { data: res, error } = await supabase.storage
        .from(BUCKET)
        .createSignedUrls(missing, 3600);
      if (error || !active) return;
      setPhotoUrls(prev => ({
        ...prev,
        ...Object.fromEntries(
          res.filter(r => r.signedUrl).map(r => [r.path, r.signedUrl])
        )
      }));
    })();

    return () => { active = false; };
  }, [data.stock, household, photoTick]);

  // Signierte URLs laufen nach 1 h ab -> alle 50 Minuten erneuern
  useEffect(() => {
    const t = setInterval(() => {
      setPhotoUrls({});
      setPhotoTick(x => x + 1);
    }, 50 * 60 * 1000);
    return () => clearInterval(t);
  }, []);

  /* ----- Cloud ----- */

  async function loadCloud(hid) {
    hidRef.current = hid;
    readyRef.current = false;

    const { data: rows, error } = await supabase
      .from('household_items')
      .select('id,kind,data')
      .eq('household_id', hid)
      .order('seq', { ascending: true });

    if (error) {
      setMessage(
        'Fehler beim Laden: ' + error.message +
        ' (Wurde supabase/household_items.sql im SQL-Editor ausgeführt?)'
      );
      return;
    }

    let next;

    if (rows.length) {
      next = fromRows(rows);
    } else {
      // Einmalige Übernahme der alten Daten (household_data) in die neue Tabelle
      const { data: old, error: oldError } = await supabase
        .from('household_data')
        .select('data')
        .eq('household_id', hid)
        .maybeSingle();

      if (oldError) {
        setMessage(oldError.message);
        return;
      }

      const od = old?.data && Object.keys(old.data).length ? old.data : null;
      next = od?.migrated ? normalize({}) : od ? normalize(od) : emptyData();

      const initialRows = toRows(next, hid);
      if (initialRows.length) {
        const { error: insError } = await supabase
          .from('household_items')
          .upsert(initialRows, { onConflict: 'household_id,id' });
        if (insError) {
          setMessage('Fehler bei der Datenübernahme: ' + insError.message);
          return;
        }
      }

      // Alte Daten bleiben als Sicherung erhalten, aber werden nicht erneut importiert
      await supabase
        .from('household_data')
        .upsert({ household_id: hid, data: { ...(od || {}), migrated: true } });
    }

    commit(next);
    readyRef.current = true;
    setCloudReady(true);

    if (window.__vorratsChannel) {
      supabase.removeChannel(window.__vorratsChannel);
    }

    window.__vorratsChannel = supabase
      .channel('items-' + hid)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'household_items',
          filter: `household_id=eq.${hid}`
        },
        p => {
          if (p.eventType !== 'DELETE') applyRemote(p.new);
        }
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'household_items' },
        p => applyRemoteDelete(p.old)
      )
      .subscribe();
  }

  // Anmeldung und Registrierung
  async function auth() {
    setBusy(true);
    setMessage('');

    const fn = authMode === 'signup'
      ? supabase.auth.signUp({ email, password })
      : supabase.auth.signInWithPassword({ email, password });

    const { error } = await fn;

    setBusy(false);

    setMessage(
      error
        ? error.message
        : 'Konto verarbeitet. Bei einer Registrierung bitte das E-Mail-Postfach prüfen, falls Supabase eine Bestätigung verlangt.'
    );
  }

  async function enterHousehold(fnName, args) {
    setBusy(true);

    const { data: hid, error } = await supabase.rpc(fnName, args);

    setBusy(false);

    if (error) {
      setMessage(error.message);
      return;
    }

    const { data: h, error: homeError } = await supabase
      .from('households')
      .select('*')
      .eq('id', hid)
      .single();

    if (homeError) {
      setMessage(homeError.message);
      return;
    }

    setHousehold(h);
    await loadCloud(hid);
  }

  const createHome = () =>
    enterHousehold('create_household', { household_name: houseName });

  const joinHome = () =>
    enterHousehold('join_household', { invite_code: joinCode.trim().toUpperCase() });

  async function logout() {
    if (window.__vorratsChannel) {
      supabase?.removeChannel(window.__vorratsChannel);
      window.__vorratsChannel = null;
    }
    await supabase?.auth.signOut();
    setHousehold(null);
    setCloudReady(false);
    readyRef.current = false;
    hidRef.current = null;
  }

  function resetDemo() {
    if (confirm('Ausgangsdaten wiederherstellen? Lokale Änderungen gehen verloren.')) {
      commit(emptyData());
    }
  }

  /* ----- Fotos ----- */

  async function uploadPhoto(file, id) {
    const ext =
      file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const path = `${household.id}/products/${id}-${Date.now()}.${ext}`;
    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(path, file, { contentType: file.type, upsert: false });
    if (error) throw error;
    return path;
  }

  async function removeFromStorage(path) {
    if (!path || !supabase) return;
    await supabase.storage.from(BUCKET).remove([path]);
  }

  /* ----- Barcode ----- */

  async function handleScan(ean) {
    const target = scanTarget;
    setScanTarget(null);
    setMessage('Suche Produkt zu ' + ean + '…');

    const known = dataRef.current.stock.find(s => s.ean === ean);
    const info = await lookupEan(ean);

    if (target === 'stock') {
      setStockForm(f => ({ ...f, name: known?.name || info?.name || f.name, ean }));
    } else {
      setCatalogForm(f => ({
        ...f,
        name: info?.name || f.name,
        size: info?.size ? String(info.size) : f.size,
        unit: info?.unit || f.unit,
        ean
      }));
    }

    setMessage(
      known || info
        ? 'Produkt erkannt – bitte Angaben prüfen.'
        : `Barcode ${ean} nicht gefunden. Bitte den Namen manuell eintragen.`
    );
  }

  /* ----- Aktionen: Vorrat ----- */

  const addStock = async e => {
    e.preventDefault();

    if (!stockForm.name.trim()) return;

    if (photoFile) {
      if (!supabase || !household) {
        setMessage('Für Fotos muss ein Haushalt verbunden sein.');
        return;
      }
      const pe = photoError(photoFile);
      if (pe) {
        setMessage(pe);
        return;
      }
    }

    setPhotoBusy(true);
    setMessage('');

    const id = crypto.randomUUID();
    let photoPath = '';

    try {
      if (photoFile) photoPath = await uploadPhoto(photoFile, id);

      update(d => {
        const s = {
          ...defaultStock(stockForm.name.trim(), stockForm.location),
          id,
          closed: Math.max(0, +stockForm.closed || 0),
          opened: Math.max(0, +stockForm.opened || 0),
          unit: stockForm.unit,
          expiry: stockForm.expiry,
          min: Math.max(0, +stockForm.min || 0),
          ean: stockForm.ean,
          photoPath
        };
        d.stock.push(s);
        logMove(d, s, 'in', s.closed + s.opened, 'Neues Produkt', 'stock');
      });

      setStockForm({
        ...stockForm,
        name: '', closed: '1', opened: '0', expiry: '', min: '0', ean: ''
      });
      setPhotoFile(null);
      setMessage('Produkt erfolgreich gespeichert.');
    } catch (error) {
      setMessage('Fehler beim Speichern des Fotos: ' + error.message);
    } finally {
      setPhotoBusy(false);
    }
  };

  const startEdit = (kind, id) => {
    setEditing({ kind, id });
    setEditPhotoFile(null);
    setEditPhotoRemove(false);
  };
  const cancelEdit = () => setEditing(null);

  const saveStock = async (id, f) => {
    const cur = dataRef.current.stock.find(s => s.id === id);
    if (!cur) return;

    setPhotoBusy(true);
    setMessage('');

    try {
      let photoPath = cur.photoPath || '';

      if (editPhotoFile) {
        if (!supabase || !household) {
          throw new Error('Für Fotos muss ein Haushalt verbunden sein.');
        }
        const pe = photoError(editPhotoFile);
        if (pe) throw new Error(pe);

        const newPath = await uploadPhoto(editPhotoFile, id);
        await removeFromStorage(photoPath);
        photoPath = newPath;
      } else if (editPhotoRemove && photoPath) {
        await removeFromStorage(photoPath);
        photoPath = '';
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
        s.photoPath = photoPath;

        const diff = s.closed + s.opened - before;
        if (diff !== 0) {
          logMove(d, s, diff > 0 ? 'in' : 'out', Math.abs(diff), 'Korrektur', 'stock');
        }
      });

      setEditing(null);
    } catch (error) {
      setMessage('Fehler beim Speichern: ' + error.message);
    } finally {
      setPhotoBusy(false);
    }
  };

  const consumeStock = (id, which) =>
    update(d => {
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
    removeFromStorage(x.photoPath);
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

  const addMeal = e => {
    e.preventDefault();

    if (!mealForm.name.trim()) return;

    const meal = {
      id: crypto.randomUUID(),
      name: mealForm.name.trim(),
      date: mealForm.date,
      portions: Math.max(0, +mealForm.portions || 0),
      location: mealForm.location,
      box: mealForm.box,
      category: mealForm.category,
      photo: '',
      recipeUrl: normUrl(mealForm.recipeUrl),
      recipeText: mealForm.recipeText
    };

    update(d => {
      d.freezerMeals.push(meal);
      logMove(d, meal, 'in', meal.portions, 'Neues Gericht', 'freezer');
    });

    setMealForm({
      ...mealForm,
      name: '', portions: '1', box: '', recipeUrl: '', recipeText: ''
    });
  };

  const saveMeal = (id, f) => {
    update(d => {
      const m = d.freezerMeals.find(x => x.id === id);
      if (!m) return;
      const before = m.portions;

      m.name = f.name.trim() || m.name;
      m.date = f.date || m.date;
      m.portions = Math.round(num(f.portions));
      m.location = f.location;
      m.box = f.box;
      m.category = f.category;
      m.recipeUrl = normUrl(f.recipeUrl);
      m.recipeText = f.recipeText;

      const diff = m.portions - before;
      if (diff !== 0) {
        logMove(d, m, diff > 0 ? 'in' : 'out', Math.abs(diff), 'Korrektur', 'freezer');
      }
    });
    setEditing(null);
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
    }));

    setCatalogForm({
      ...catalogForm,
      name: '', size: '', usual: '', target: '', ean: ''
    });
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
    });
    setEditing(null);
  };

  const addToStock = product => {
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

  const savePrice = p => {
    const v = parsePrice(offerPrice[p.id]);
    if (!v) return;

    const size = parsePrice(offerSize[p.id]) || p.packSize || 1;
    const equivalent = (v / size) * (p.packSize || 1); // Preis für unsere Packungsgröße

    update(d => {
      const c = d.catalog.find(x => x.id === p.id);
      if (!c) return;
      c.priceHistory = [
        ...(c.priceHistory || []),
        { date: today(), price: v, size, shop: (offerShop[p.id] || '').trim() }
      ].slice(-30);
      if (equivalent < c.bestPrice) {
        c.bestPrice = Math.round(equivalent * 100) / 100;
      }
    });

    setOfferPrice(o => ({ ...o, [p.id]: '' }));
    setOfferSize(o => ({ ...o, [p.id]: '' }));
    setOfferShop(o => ({ ...o, [p.id]: '' }));
    setMessage('Preis gespeichert.');
  };

  const checkOffer = p => {
    const v = parsePrice(offerPrice[p.id]);
    if (!v) return null;

    // Vergleich über den Grundpreis (pro g / ml / Stk), damit Packungsgrößen egal sind
    const size = parsePrice(offerSize[p.id]) || p.packSize || 1;
    const ps = p.packSize || 1;
    const offerU = v / size;
    const usualU = p.usualPrice / ps;
    const targetU = p.targetPrice / ps;

    if (offerU <= targetU) {
      return { kind: 'good', label: 'Sehr gutes Angebot: kaufen, falls nötig' };
    }
    if (offerU <= usualU * 0.92) {
      return { kind: 'mid', label: 'Mäßiger Rabatt' };
    }
    if (offerU < usualU) {
      return { kind: 'mid', label: 'Kleiner Rabatt; nicht auf Vorrat kaufen' };
    }
    return { kind: 'bad', label: 'Kein echtes Angebot' };
  };

  const offerStock = p =>
    data.stock
      .filter(s => s.name === p.name)
      .reduce((a, s) => a + s.closed + s.opened, 0);

  /* ----- Aktionen: Einkaufsliste ----- */

  const addShopping = e => {
    e.preventDefault();

    if (!shoppingName.trim()) return;

    update(d => d.shopping.push({
      id: crypto.randomUUID(),
      name: shoppingName.trim(),
      done: false,
      qty: 1
    }));

    setShoppingName('');
  };

  const toggleShopping = id =>
    update(d => {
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
    });
    setEditing(null);
  };

  const clearDone = () =>
    update(d => {
      d.shopping = d.shopping.filter(s => !s.done);
    });

  /* ----- Abgeleitete Daten ----- */

  const q = search.toLowerCase();

  const stockFiltered = useMemo(
    () => data.stock.filter(x => x.name.toLowerCase().includes(q)),
    [data.stock, search]
  );

  const mealsView = useMemo(() => {
    const list = data.freezerMeals.filter(
      x => x.name.toLowerCase().includes(q) && (!mealCat || x.category === mealCat)
    );
    if (mealSort === 'age') list.sort((a, b) => a.date.localeCompare(b.date));
    else if (mealSort === 'name') list.sort((a, b) => a.name.localeCompare(b.name, 'de'));
    else if (mealSort === 'cat') {
      list.sort((a, b) =>
        (a.category || 'zzz').localeCompare(b.category || 'zzz', 'de') ||
        a.date.localeCompare(b.date)
      );
    }
    return list;
  }, [data.freezerMeals, search, mealSort, mealCat]);

  const freezerLog = useMemo(
    () => data.freezerLog.filter(
      x => x.scope === 'freezer' && x.name.toLowerCase().includes(q)
    ),
    [data.freezerLog, search]
  );

  const stockLog = useMemo(
    () => data.freezerLog.filter(
      x => x.scope === 'stock' && x.name.toLowerCase().includes(q)
    ),
    [data.freezerLog, search]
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

  const nav = [
    ['home', 'Übersicht', LayoutDashboard],
    ['stock', 'Vorrat', Archive],
    ['freezer', 'Gefrierschrank', Snowflake],
    ['offers', 'Angebote', Tags],
    ['shopping', 'Einkauf', ShoppingCart]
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
                : <><RefreshCw size={15}/> Verbinde…</>
              : <><CloudOff size={15}/> Lokaler Modus</>}
          </span>

          {session && (
            <button className="icon-btn" title="Abmelden" onClick={logout}>
              <LogOut size={17}/>
            </button>
          )}
        </div>
      </header>

      {supabase && !household && session && (
        <div className="setup card">
          <h2>Haushalt einrichten</h2>

          <p>
            Erstelle einen Haushalt und teile den Code mit user-b,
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

        {message && <div className="notice">{message}</div>}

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
                <small>{data.freezerMeals.length} zubereitete Gerichte</small>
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

            {expiring.length > 0 && (
              <section className="card" style={{ marginBottom: 16 }}>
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
              </section>
            )}

            <div className="two-col">
              <section className="card">
                <h2>Zuerst verbrauchen</h2>

                {[...data.freezerMeals]
                  .filter(x => x.portions > 0)
                  .sort((a, b) => a.date.localeCompare(b.date))
                  .slice(0, 4)
                  .map(x => (
                    <div className="compact-row" key={x.id}>
                      <span
                        style={{
                          width: 10, height: 10, borderRadius: '50%', flex: 'none',
                          background: AGE_COLOR[ageKey(x.date)]
                        }}
                      />

                      <div>
                        <b>{x.name}</b>
                        <small>
                          {fmtDate(x.date)} · {x.portions} Portionen
                        </small>
                      </div>
                    </div>
                  ))}

                {!data.freezerMeals.length && (
                  <p className="muted">Noch keine Gerichte vorhanden.</p>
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
                  Einfache Kontrolle: geschlossene und geöffnete Packungen.
                </p>
              </div>
            </div>

            {viewSwitch(stockView, setStockView, data.freezerLog.filter(x => x.scope === 'stock').length)}

            {stockView === 'stock' && (
              <>
                <form className="form-card card" onSubmit={addStock}>
                  <h2><Plus size={18}/> Produkt hinzufügen</h2>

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
                      Lagerort
                      <select
                        value={stockForm.location}
                        onChange={e =>
                          setStockForm({ ...stockForm, location: e.target.value })
                        }
                      >
                        {STOCK_LOCATIONS.map(l => <option key={l}>{l}</option>)}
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

                    <label>
                      Foto des Produkts
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        capture="environment"
                        onChange={e => setPhotoFile(e.target.files?.[0] || null)}
                      />
                    </label>
                  </div>

                  {photoPreview && (
                    <div style={{ margin: '12px 0' }}>
                      <p>Vorschau:</p>

                      <img
                        src={photoPreview}
                        alt="Vorschau des Produkts"
                        style={{
                          width: 120, height: 120,
                          objectFit: 'cover', borderRadius: 12
                        }}
                      />

                      <button
                        type="button"
                        className="secondary"
                        onClick={() => setPhotoFile(null)}
                      >
                        Foto entfernen
                      </button>
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button className="primary" disabled={photoBusy}>
                      <Plus size={16}/>
                      {photoBusy ? 'Speichern…' : 'Im Bestand speichern'}
                    </button>

                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setScanTarget('stock')}
                    >
                      <ScanLine size={16}/> Barcode scannen
                    </button>
                  </div>

                  {stockForm.ean && (
                    <small className="muted">Barcode: {stockForm.ean}</small>
                  )}
                </form>

                <div className="list-head">
                  <h2>Das ist zu Hause ({data.stock.length})</h2>
                  {searchBox('Produkt suchen…')}
                </div>

                {stockFiltered.map(x => {
                  if (isEditing('stock', x.id)) {
                    return (
                      <EditForm
                        key={x.id}
                        fields={STOCK_FIELDS}
                        initial={x}
                        busy={photoBusy}
                        onCancel={cancelEdit}
                        onSave={f => saveStock(x.id, f)}
                        extra={
                          <div style={{ margin: '8px 0' }}>
                            <label>
                              Foto ändern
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
                          </div>
                        }
                      />
                    );
                  }

                  const exp = expiryInfo(x.expiry);
                  const low = x.min > 0 && x.closed + x.opened < x.min;

                  return (
                    <div className="item-row card" key={x.id}>
                      <div className="item-main">
                        {photoUrls[x.photoPath] ? (
                          <img
                            src={photoUrls[x.photoPath]}
                            alt={x.name}
                            style={{
                              width: 64, height: 64,
                              objectFit: 'cover', borderRadius: 10
                            }}
                          />
                        ) : (
                          <Package/>
                        )}

                        <div>
                          <b>{x.name}</b>

                          <small>
                            {x.location} · {x.closed} geschlossen · {x.opened} geöffnet
                            {x.expiry ? ' · MHD ' + fmtDate(x.expiry) : ''}
                            {x.min > 0 ? ` · Min. ${x.min}` : ''}
                            {exp && <span style={badgeStyle(exp.kind)}>{exp.text}</span>}
                            {low && <span style={badgeStyle('warn')}>unter Mindestbestand</span>}
                          </small>
                        </div>
                      </div>

                      <div className="actions">
                        <button
                          title="Geöffnete Packung verbrauchen"
                          onClick={() => consumeStock(x.id, 'opened')}
                        >
                          <Minus size={16}/> geöffnet
                        </button>

                        <button
                          title="Geschlossene Packung verbrauchen"
                          onClick={() => consumeStock(x.id, 'closed')}
                        >
                          <Minus size={16}/> geschlossen
                        </button>

                        <button title="Bearbeiten" onClick={() => startEdit('stock', x.id)}>
                          <Pencil size={16}/>
                        </button>

                        <button
                          className="danger-icon"
                          title="Löschen"
                          onClick={() => deleteStock(x)}
                        >
                          <Trash2 size={16}/>
                        </button>
                      </div>
                    </div>
                  );
                })}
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

            {viewSwitch(freezerView, setFreezerView, data.freezerLog.filter(x => x.scope === 'freezer').length)}

            {freezerView === 'stock' && (
              <>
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
                      Portionen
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
                  </div>

                  <button className="primary">
                    <Plus size={16}/> Gericht speichern
                  </button>
                </form>

                <div className="list-head">
                  <h2>Bestand ({data.freezerMeals.length})</h2>
                  {searchBox('Gericht suchen…')}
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

                {mealsView.map(x => {
                  if (isEditing('meal', x.id)) {
                    return (
                      <EditForm
                        key={x.id}
                        fields={MEAL_FIELDS}
                        initial={x}
                        onCancel={cancelEdit}
                        onSave={f => saveMeal(x.id, f)}
                      />
                    );
                  }

                  const age = ageKey(x.date);

                  return (
                    <div className="item-row card" key={x.id} style={{ flexWrap: 'wrap' }}>
                      <div className="item-main">
                        <Snowflake/>

                        <div>
                          <b>
                            <span
                              title={AGE_LABEL[age] || 'frisch'}
                              style={{
                                display: 'inline-block', width: 10, height: 10,
                                borderRadius: '50%', marginRight: 6,
                                background: AGE_COLOR[age]
                              }}
                            />
                            {x.name}
                          </b>
                          <small>
                            {fmtDate(x.date)} · {x.location}
                            {x.box ? ' · ' + x.box : ''}
                            {' · '}{daysSince(x.date)} Tage
                            {x.category && <span style={badgeStyle('info')}>{x.category}</span>}
                          </small>

                          {(x.recipeUrl || x.recipeText) && (
                            <small>
                              {x.recipeUrl && (
                                <a href={x.recipeUrl} target="_blank" rel="noreferrer">
                                  <ExternalLink size={12}/> Rezept
                                </a>
                              )}
                              {x.recipeUrl && x.recipeText ? ' · ' : ''}
                              {x.recipeText && (
                                <button
                                  type="button"
                                  className="link"
                                  onClick={() =>
                                    setOpenRecipes(o => ({ ...o, [x.id]: !o[x.id] }))
                                  }
                                >
                                  {openRecipes[x.id] ? 'Notizen ausblenden' : 'Notizen anzeigen'}
                                </button>
                              )}
                            </small>
                          )}
                        </div>
                      </div>

                      <div className="portion">
                        <b>{x.portions}</b>
                        <small>Portionen</small>
                      </div>

                      <div className="actions">
                        <button
                          disabled={x.portions <= 0}
                          onClick={() => update(d => {
                            const m = d.freezerMeals.find(m => m.id === x.id);
                            if (m && m.portions > 0) {
                              m.portions--;
                              logMove(d, m, 'out', 1, '', 'freezer');
                            }
                          })}
                        >
                          <Minus size={16}/> 1 entnehmen
                        </button>

                        <button
                          onClick={() => update(d => {
                            const m = d.freezerMeals.find(m => m.id === x.id);
                            if (m) {
                              m.portions++;
                              logMove(d, m, 'in', 1, '', 'freezer');
                            }
                          })}
                        >
                          <Plus size={16}/> Hinzufügen
                        </button>

                        <button title="Bearbeiten" onClick={() => startEdit('meal', x.id)}>
                          <Pencil size={16}/>
                        </button>

                        <button
                          className="danger-icon"
                          title="Gericht löschen"
                          onClick={() => {
                            if (!confirm(`„${x.name}“ wirklich löschen?`)) return;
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

                      {openRecipes[x.id] && x.recipeText && (
                        <p
                          style={{
                            flexBasis: '100%', whiteSpace: 'pre-wrap',
                            margin: '8px 0 0', fontSize: 14
                          }}
                        >
                          {x.recipeText}
                        </p>
                      )}
                    </div>
                  );
                })}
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
                    {CATALOG_LOCATIONS.map(l => <option key={l}>{l}</option>)}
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

            <div className="catalog">
              {data.catalog.map(p => {
                if (isEditing('catalog', p.id)) {
                  return (
                    <EditForm
                      key={p.id}
                      fields={CATALOG_FIELDS}
                      initial={p}
                      onCancel={cancelEdit}
                      onSave={f => saveCatalog(p.id, f)}
                    />
                  );
                }

                const result = checkOffer(p);
                const offerV = parsePrice(offerPrice[p.id]);
                const offerSz = parsePrice(offerSize[p.id]) || p.packSize || 1;
                const history = (p.priceHistory || []).slice(-5).reverse();

                return (
                  <div className="card offer" key={p.id}>
                    <div className="offer-top">
                      <div>
                        <b>{p.name}</b>

                        <small>
                          Üblich {euro(p.usualPrice)}
                          {' · '}Bester Preis {euro(p.bestPrice)}
                          {' · '}Ziel {euro(p.targetPrice)}
                        </small>

                        <small>
                          Grundpreis üblich: {fmtUnitPrice(p.usualPrice, p.packSize, p.unit)}
                          {' · '}Packung: {p.packSize} {p.unit}
                        </small>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span className="stock-tag">{offerStock(p)} zu Hause</span>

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

                    <div className="offer-input" style={{ flexWrap: 'wrap' }}>
                      <label>
                        Angebotspreis (€)
                        <input
                          inputMode="decimal"
                          placeholder="z. B. 0,89"
                          value={offerPrice[p.id] || ''}
                          onChange={e =>
                            setOfferPrice(o => ({ ...o, [p.id]: e.target.value }))
                          }
                        />
                      </label>

                      <label>
                        Packung im Angebot ({p.unit})
                        <input
                          inputMode="decimal"
                          placeholder={String(p.packSize)}
                          value={offerSize[p.id] || ''}
                          onChange={e =>
                            setOfferSize(o => ({ ...o, [p.id]: e.target.value }))
                          }
                        />
                      </label>

                      <label>
                        Geschäft
                        <input
                          placeholder="Optional"
                          value={offerShop[p.id] || ''}
                          onChange={e =>
                            setOfferShop(o => ({ ...o, [p.id]: e.target.value }))
                          }
                        />
                      </label>
                    </div>

                    {offerV > 0 && (
                      <small className="muted">
                        Grundpreis Angebot: {fmtUnitPrice(offerV, offerSz, p.unit)}
                      </small>
                    )}

                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                      <button
                        type="button"
                        className="secondary"
                        disabled={!offerV}
                        onClick={() => savePrice(p)}
                      >
                        <Check size={15}/> Preis merken
                      </button>

                      <button
                        type="button"
                        className="secondary"
                        onClick={() => addToStock(p)}
                      >
                        <Plus size={15}/> 1 zum Vorrat
                      </button>
                    </div>

                    {result && (
                      <div className={'verdict ' + result.kind}>
                        {result.label}
                        {result.kind === 'good' && offerStock(p) > 0
                          ? ' · Ihr habt noch Vorrat, prüft, ob ihr mehr braucht.'
                          : ''}
                      </div>
                    )}

                    {history.length > 0 && (
                      <small className="muted" style={{ display: 'block', marginTop: 8 }}>
                        Preisverlauf:{' '}
                        {history.map((h, i) => (
                          <span key={i}>
                            {i > 0 ? ' · ' : ''}
                            {fmtDate(h.date)} {euro(h.price)}
                            {h.size && h.size !== p.packSize ? ` (${h.size} ${p.unit})` : ''}
                            {h.shop ? ` @ ${h.shop}` : ''}
                          </span>
                        ))}
                      </small>
                    )}
                  </div>
                );
              })}
            </div>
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
                  Produkte unter dem Mindestbestand werden automatisch ergänzt.
                </p>
              </div>
            </div>

            <form className="shopping-add" onSubmit={addShopping}>
              <input
                placeholder="Produkt hinzufügen…"
                value={shoppingName}
                onChange={e => setShoppingName(e.target.value)}
              />

              <button className="primary">
                <Plus size={17}/> Hinzufügen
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
                          <span style={badgeStyle('info')}>automatisch (Mindestbestand)</span>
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
              Code für user-b: <b>{household.join_code}</b>
            </span>
          )}
        </div>
      </footer>

      {scanTarget && (
        <BarcodeScanner
          onDetect={handleScan}
          onClose={() => setScanTarget(null)}
        />
      )}

    </div>
  );
}

export default App;
