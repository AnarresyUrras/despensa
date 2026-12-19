import { useState } from 'react';
import { LocationSelect } from '../../components/ui/LocationSelect.jsx';
import { effectiveLocationId, legacyLocationId } from '../../domain/legacyLocationSelection.js';
import { Plus, ScanLine, History, Pencil, Trash2, Check, ShoppingCart, Package, ChevronRight, Tag, Info } from 'lucide-react';
import { CATALOG_UNITS } from '../../constants/units.js';
import { euro, fmtUnitPrice, parsePrice } from '../../utils/prices.js';
import { fmtDate } from '../../utils/dates.js';
import { EditForm } from '../../components/ui/EditForm.jsx';
import { Button, IconButton } from '../../components/ui/Button.jsx';
import './offers.css';

const filters = [
  { id: 'all', label: 'Alle' },
  { id: 'offer', label: 'Mit Angebot' },
  { id: 'target', label: 'Niedriger Preis' }
];

function CatalogForm({ catalogForm, setCatalogForm, locations, addCatalog }) {
  const change = key => e => setCatalogForm({ ...catalogForm, [key]: e.target.value });
  return (
    <form className="form-card card" onSubmit={addCatalog}>
      <h2><Plus size={18}/> Neues Produkt beobachten</h2>
      <div className="form-grid">
        <label>Name<input required value={catalogForm.name} onChange={change('name')}/></label>
        <label>Packungsgröße<input type="number" min="1" value={catalogForm.size} onChange={change('size')}/></label>
        <label>Einheit<select value={catalogForm.unit} onChange={change('unit')}>
          {CATALOG_UNITS.map(u => <option key={u}>{u}</option>)}
        </select></label>
        <label>Üblicher Preis (€)<input type="number" step="0.01" min="0.01" value={catalogForm.usual} onChange={change('usual')}/></label>
        <label>Zielpreis (€)<input type="number" step="0.01" value={catalogForm.target} onChange={change('target')} placeholder="Automatisch: −20 %"/></label>
        <label>Üblicher Lagerort<LocationSelect locations={locations} value={effectiveLocationId(catalogForm.defaultLocationId, locations)} onChange={change('defaultLocationId')}/></label>
      </div>
      <Button type="submit"><Plus size={16}/> Zur Beobachtung hinzufügen</Button>
      {catalogForm.ean && <small className="muted ux07-barcode">Barcode: {catalogForm.ean}</small>}
    </form>
  );
}

function getRows(product, shopsOf, lastPrice, verdictFor) {
  return shopsOf(product).map(shop => {
    const last = lastPrice(product, shop);
    const size = last ? (last.size || product.packSize || 1) : 0;
    return { shop, last, size, verdict: last ? verdictFor(product, last.price, size) : null };
  });
}

// Decorative illustrations only; they are not product images or catalog metadata.
const productIllustrations = [
  [/hafer|m[üu]sli|flocken|mehl|getreide/i, '🌾'],
  [/tomat|passata/i, '🍅'],
  [/reis/i, '🍚'],
  [/kaffee/i, '☕'],
  [/öl|oel|olive/i, '🫒'],
  [/spinat|salat/i, '🥬'],
  [/erbse|bohne|linse|kichererbse/i, '🫛'],
  [/brokkoli|broccoli/i, '🥦'],
  [/nudel|pasta|tortellini|spaghetti/i, '🍝'],
  [/milch|joghurt|quark/i, '🥛'],
  [/käse|kaese/i, '🧀'],
  [/apfel/i, '🍎'],
  [/banane/i, '🍌'],
  [/kartoffel/i, '🥔'],
  [/brot|brötchen/i, '🍞'],
  [/lachs|fisch|thunfisch/i, '🐟'],
  [/hähnchen|haehnchen|pute|huhn/i, '🍗']
];

function ProductIllustration({ name }) {
  const symbol = productIllustrations.find(([pattern]) => pattern.test(name))?.[1];
  return <span className="ux07-product-icon" aria-hidden="true">{symbol || <Package size={23}/>}</span>;
}

function PriceBadge({ verdict, best }) {
  const tone = verdict.label === 'Guter Preis' ? 'good' : verdict.kind;
  return <span className="ux07-verdict" data-tone={tone}>{best ? '★ ' : ''}{verdict.label}</span>;
}

function ProductDetail({ product: p, rows, offerStock, addToStock, openHistory, setOpenHistory,
  startEdit, deleteCatalog, verdictFor, offerPrice, setOfferPrice, savePrice, buyProduct, deletePrice }) {
  const [priceShop, setPriceShop] = useState(() => rows.find(r => offerPrice[p.id + '|' + r.shop])?.shop ?? null);
  const [purchaseShop, setPurchaseShop] = useState(null);
  const availablePurchases = rows.filter(row => row.last);
  const selectedPurchase = availablePurchases.find(row => row.shop === purchaseShop);
  const history = [...(p.priceHistory || [])].reverse();
  const cheapest = Math.min(...rows.filter(r => r.last).map(r => r.last.price / r.size), Infinity);
  const selectedShop = rows.find(row => row.shop === priceShop)?.shop;
  const priceKey = p.id + '|' + selectedShop;
  const typed = parsePrice(offerPrice[priceKey]);
  return (
    <section className="card offer ux07-detail" aria-label={`Details: ${p.name}`}>
      <div className="ux07-detail-head">
        <ProductIllustration name={p.name}/>
        <div className="ux07-grow"><h2>{p.name}</h2><p className="muted">{p.packSizeKnown === false ? 'Füllmenge unbekannt' : `${p.packSize} ${p.unit}`} · Vorrat: {offerStock(p)}</p></div>
        <IconButton label="Bearbeiten" onClick={() => startEdit(p.id)}><Pencil size={16}/></IconButton>
        <IconButton label="Löschen" onClick={() => deleteCatalog(p)}><Trash2 size={16}/></IconButton>
      </div>
      <div className="ux07-price-summary">
        <div><small>Üblicher Preis</small><strong>{euro(p.usualPrice)}</strong></div>
        <div><small>Zielpreis</small><strong>{euro(p.targetPrice)}</strong></div>
        <div><small>Bester Preis</small><strong>{euro(p.bestPrice)}</strong>{!history.length && <small className="ux07-reference-price">Referenzwert</small>}</div>
      </div>
      <p className="muted">Grundpreis üblich: {fmtUnitPrice(p.usualPrice, p.packSize, p.unit)}</p>
      <h3 className="ux07-comparison-title"><Tag size={20} aria-hidden="true"/> Preisvergleich <span>(letzte erfasste Preise)</span><Info size={18} aria-hidden="true"/></h3>
      <p className="muted ux07-price-note">Letzte erfasste Preise je Supermarkt, keine Live-Angebote.</p>
      <div className="ux07-retailers">
        <table className="ux07-comparison-table" aria-label="Preisvergleich nach Supermarkt" role="table">
          <thead><tr><th scope="col">Markt</th><th scope="col">Preis (Packung)</th><th scope="col">Grundpreis</th><th scope="col">Erfasst am</th><th scope="col">Bewertung</th><th scope="col">Aktionen</th></tr></thead>
          <tbody>{rows.map(({ shop, last, size, verdict }) => (
            <tr key={shop} data-best={Boolean(last && last.price / size === cheapest)}>
              <th scope="row">{shop}</th>
              <td data-label="Preis">{last ? <strong>{euro(last.price)}</strong> : <span className="muted">Kein Preis erfasst</span>}</td>
              <td data-label="Grundpreis">{last ? fmtUnitPrice(last.price, size, p.unit) : '–'}</td>
              <td data-label="Erfasst am">{last ? fmtDate(last.date) : '–'}</td>
              <td data-label="Bewertung">{last ? <PriceBadge verdict={verdict} best={last.price / size === cheapest}/> : '–'}</td>
              <td><div className="ux07-row-actions">
                <IconButton label={`Preis erfassen: ${shop}`} onClick={() => { setPriceShop(shop); setPurchaseShop(null); }}><Pencil size={16}/></IconButton>
                <Button variant="ghost" className="icon-btn ui-icon-button" title="Gekauft: Ausgabe erfassen und zum Vorrat hinzufügen (letzter Preis)" aria-label={`Gekauft: ${shop}`} disabled={!last} onClick={() => buyProduct(p, shop, last)}><ShoppingCart size={16}/></Button>
              </div></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <div className="ux07-actions ux07-detail-actions">
        <Button onClick={() => { setPriceShop(selectedShop ? null : rows[0]?.shop ?? null); setPurchaseShop(null); }} disabled={!rows.length} aria-expanded={Boolean(selectedShop)}><Tag size={17}/> Preis erfassen</Button>
        <Button variant="outline" disabled={!availablePurchases.length} aria-expanded={purchaseShop !== null} onClick={() => { setPurchaseShop(purchaseShop === null ? '' : null); setPriceShop(null); }}><ShoppingCart size={17}/> Gekauft</Button>
        <Button variant="outline" onClick={() => addToStock(p)}><Package size={17}/> 1 zum Vorrat</Button>
        <Button variant="outline" aria-expanded={Boolean(openHistory[p.id])} onClick={() => setOpenHistory(o => ({ ...o, [p.id]: !o[p.id] }))}><History size={17}/> Preisverlauf ({history.length})</Button>
      </div>
      {purchaseShop !== null && <div className="ux07-price-entry">
        <label>Supermarkt für Einkauf<select value={purchaseShop} onChange={e => setPurchaseShop(e.target.value)}>
          <option value="">Markt auswählen</option>{availablePurchases.map(row => <option key={row.shop} value={row.shop}>{row.shop} · {euro(row.last.price)}</option>)}
        </select></label>
        <Button disabled={!selectedPurchase} onClick={() => { if (selectedPurchase) buyProduct(p, selectedPurchase.shop, selectedPurchase.last); }}>Einkauf buchen</Button>
      </div>}
      {selectedShop && (
        <div className="ux07-price-entry">
          <label>Supermarkt<select value={selectedShop} onChange={e => setPriceShop(e.target.value)}>{rows.map(r => <option key={r.shop}>{r.shop}</option>)}</select></label>
          <label>Neuer Preis (€)<input inputMode="decimal" placeholder="0,89" value={offerPrice[priceKey] || ''}
            onChange={e => setOfferPrice(o => ({ ...o, [priceKey]: e.target.value }))}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (Number.isFinite(typed) && typed > 0) savePrice(p, selectedShop); } }}/></label>
          <Button variant="secondary" title="Preis speichern" disabled={!(Number.isFinite(typed) && typed > 0)} onClick={() => savePrice(p, selectedShop)}><Check size={15}/> Preis speichern</Button>
          <Button variant="ghost" onClick={() => setPriceShop(null)}>Schließen</Button>
        </div>
      )}
      {openHistory[p.id] && <section className="ux07-history">
        <h3>Preisverlauf</h3>
        {!history.length && <p className="muted">Noch keine Preise gespeichert.</p>}
        {history.map((h, i) => <div key={i} className="ux07-retailer">
          <div className="ux07-grow"><b>{h.shop || '–'}</b><small>{fmtDate(h.date)} · {fmtUnitPrice(h.price, h.size || p.packSize || 1, p.unit)}</small>
            <PriceBadge verdict={verdictFor(p, h.price, h.size || p.packSize || 1)}/></div>
          <strong>{euro(h.price)}</strong>
          <IconButton label="Eintrag löschen" onClick={() => deletePrice(p, h)}><Trash2 size={14}/></IconButton>
        </div>)}
      </section>}
    </section>
  );
}

export function OffersView({ catalogForm, setCatalogForm, locations, addCatalog, onScan, catalogCount,
  searchBox, catalogView, isEditing, fields, cancelEdit, saveCatalog, shopsOf, lastPrice, offerStock,
  addToStock, openHistory, setOpenHistory, startEdit, deleteCatalog, verdictFor, offerPrice, setOfferPrice,
  savePrice, buyProduct, deletePrice }) {
  const [formOpen, setFormOpen] = useState(() => Boolean(catalogForm.ean || catalogForm.name || catalogForm.usual || catalogForm.size || catalogForm.target));
  const [selectedId, setSelectedId] = useState(null);
  const [filter, setFilter] = useState('all');
  const entries = catalogView.map(product => {
    const rows = getRows(product, shopsOf, lastPrice, verdictFor);
    return { product, rows, offer: rows.some(r => r.verdict && r.verdict.kind !== 'bad'), target: rows.some(r => r.verdict?.kind === 'good') };
  });
  const visible = entries.filter(e => filter === 'all' || e[filter]);
  const selected = visible.find(e => e.product.id === selectedId) ?? visible[0];
  const formVisible = formOpen;
  const openForm = () => {
    setCatalogForm(previous => ({ ...previous, defaultLocationId: effectiveLocationId(previous.defaultLocationId, locations) }));
    setFormOpen(true);
  };
  return (
    <div className="ux07-offers">
      <div className="page-title ux07-title">
        <div><p className="eyebrow">BESSER EINKAUFEN</p><h1>Angebote und Preise</h1><p>Preise vergleichen, gute Angebote festhalten und Einkäufe günstig planen.</p></div>
        <div className="ux07-actions">
          <Button aria-expanded={formVisible} onClick={() => formOpen ? setFormOpen(false) : openForm()}><Plus size={16}/> Produkt</Button>
          <Button variant="outline" onClick={() => { openForm(); onScan(); }}><ScanLine size={16}/> Barcode scannen</Button>
        </div>
      </div>
      {formVisible && <CatalogForm catalogForm={catalogForm} setCatalogForm={setCatalogForm} locations={locations} addCatalog={addCatalog}/>}
      <div className="ux07-offers-grid">
        <section className="card ux07-catalog" aria-label="Produktkatalog">
          <h2>Beobachtete Produkte ({catalogCount})</h2>
          {searchBox('Produkt suchen…')}
          <div className="ux07-filters" aria-label="Preisfilter">
            {filters.map(f => <Button key={f.id} variant={filter === f.id ? 'secondary' : 'outline'} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label} ({entries.filter(e => f.id === 'all' || e[f.id]).length})</Button>)}
          </div>
          {!visible.length && <p className="muted">Keine Produkte gefunden.</p>}
          <div className="ux07-product-list" tabIndex={0} role="group" aria-label="Produkte">
            {visible.map(({ product: p }) => <button key={p.id} type="button" className="ux07-product" aria-pressed={selected?.product.id === p.id} onClick={() => { if (selected?.product.id !== p.id) cancelEdit(); setSelectedId(p.id); }}>
              <ProductIllustration name={p.name}/>
              <span className="ux07-grow"><b>{p.name}</b><small>{p.packSizeKnown === false ? 'Füllmenge unbekannt' : `${p.packSize} ${p.unit}`}</small><small className="ux07-product-prices">Üblich: {euro(p.usualPrice)} <span>Ziel: {euro(p.targetPrice)}</span></small><span className="ux07-stock-pill" data-empty={offerStock(p) <= 0}><Package size={13} aria-hidden="true"/> Vorrat: {offerStock(p)}</span></span>
              <ChevronRight size={16} aria-hidden="true"/>
            </button>)}
          </div>
        </section>
        {selected && (isEditing(selected.product.id) ? <EditForm key={selected.product.id} fields={fields} initial={{ ...selected.product, defaultLocationId: legacyLocationId(locations, selected.product.defaultLocation), packSize: selected.product.packSizeKnown === false ? '' : selected.product.packSize }} onCancel={cancelEdit} onSave={f => saveCatalog(selected.product.id, f)}/> :
          <ProductDetail key={selected.product.id} product={selected.product} rows={selected.rows} offerStock={offerStock} addToStock={addToStock} openHistory={openHistory} setOpenHistory={setOpenHistory} startEdit={startEdit} deleteCatalog={deleteCatalog} verdictFor={verdictFor} offerPrice={offerPrice} setOfferPrice={setOfferPrice} savePrice={savePrice} buyProduct={buyProduct} deletePrice={deletePrice}/>)}
      </div>
    </div>
  );
}
