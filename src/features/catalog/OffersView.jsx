import { preparedLitersForPack } from '../../domain/preparedYield.js';
import { alphabetical, alphabeticalLabels } from '../../utils/alphabetical.js';
import { useAppLocale } from '../../i18n/appLocale.js';
import { useState } from 'react';
import { ProductPriceHistory } from '../pricing/PriceAnalysis.jsx';
import { LocationSelect } from '../../components/ui/LocationSelect.jsx';
import { effectiveLocationId, legacyLocationId } from '../../domain/legacyLocationSelection.js';
import { Plus, ScanLine, History, Pencil, Trash2, Check, ShoppingCart, Package, ChevronRight, Tag, Info } from 'lucide-react';
import { CATALOG_UNITS } from '../../constants/units.js';
import { parsePrice } from '../../utils/prices.js';
import { catalogFields } from './formFields.js';
import { catalogPresentation } from './catalogPresentation.js';
import { EditForm } from '../../components/ui/EditForm.jsx';
import { Button, IconButton } from '../../components/ui/Button.jsx';
import { NormalizedPurchaseForm } from '../spending/NormalizedPurchaseForm.jsx';
import { normalizedOfferPurchaseDraft } from './normalizedOffers.js';
import { ActivePromotions } from './ActivePromotions.jsx';
import { FlyerImportReview } from './FlyerImportReview.jsx';
import { hasOldCorrectedFlyerEvidence } from '../../domain/flyers/flyerReview.js';
import { PurchasePackageCorrection } from './PurchasePackageCorrection.jsx';
import { isUsualRetailerLabel, usualRetailerOptions } from './usualRetailer.js';
import { normalizeRetailerName } from '../../domain/retailerAliases.js';
import { CatalogProductSummary, UsualRetailer, paidSummary } from './CatalogProductSummary.jsx';
import './offers.css';

const filters = [
  { id: 'all', label: 'catalog.filter.all' },
  { id: 'offer', label: 'promotions.historicalOffer' },
  { id: 'target', label: 'promotions.historicalTarget' }
];

function CatalogForm({ catalogForm, setCatalogForm, locations, addCatalog, ready, normalized, retailers, t, formats }) {
  const change = key => e => setCatalogForm({ ...catalogForm, [key]: e.target.value });
  return (
    <form className="form-card card" onSubmit={e => { if (!ready) e.preventDefault(); else addCatalog(e); }}>
      <h2><Plus size={18}/> {t('catalog.form.heading')}</h2>
      <div className="form-grid">
        <label>{t('catalog.field.name')}<input required value={catalogForm.name} onChange={change('name')}/></label>
        <label>{t('catalog.field.packSize')}<input type="number" min="1" value={catalogForm.size} onChange={change('size')}/></label>
        <label>{t('catalog.field.unit')}<select value={catalogForm.unit} onChange={change('unit')}>
          {CATALOG_UNITS.map(u => <option key={u} value={u}>{u}</option>)}
        </select></label>
        <label>{t('catalog.field.usualPrice')}<input type="number" step="0.01" min="0.01" value={catalogForm.usual} onChange={change('usual')}/></label>
        <label>{t('catalog.field.usualRetailer')}<select value={catalogForm.usualRetailer ?? ''} onChange={change('usualRetailer')}>
          <option value="">{t('catalog.form.unspecifiedRetailer')}</option>
          {alphabeticalLabels(usualRetailerOptions(retailers), formats.locale).map(shop => <option key={shop} value={shop}>{shop}</option>)}
        </select></label>
        <label>{t('catalog.field.targetPrice')}<input type="number" step="0.01" value={catalogForm.target} onChange={change('target')} placeholder={t(normalized ? 'catalog.form.optional' : 'catalog.form.targetPlaceholder')}/></label>
        <label>{t('catalog.field.location')}<LocationSelect locations={locations} t={t} value={effectiveLocationId(catalogForm.defaultLocationId, locations)} onChange={change('defaultLocationId')}/></label>
      </div>
      <Button type="submit" disabled={!ready}><Plus size={16}/> {t('catalog.form.add')}</Button>
      {catalogForm.ean && <small className="muted ux07-barcode">{t('catalog.form.barcode', { code: catalogForm.ean })}</small>}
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

const ratingKeys = {
  top: 'catalog.rating.top',
  good: 'catalog.rating.good',
  smallDiscount: 'catalog.rating.smallDiscount',
  notAnOffer: 'catalog.rating.notAnOffer'
};

function PriceBadge({ verdict, best, t }) {
  if (!verdict) return <span className="muted">–</span>;
  const tone = verdict.rating === 'good' ? 'good' : verdict.kind;
  const rating = t(ratingKeys[verdict.rating]);
  return <span className="ux07-verdict" data-tone={tone}>{best ? t('catalog.comparison.bestBadge', { rating }) : rating}</span>;
}

function usualRetailerMatches(p, shop) {
  return p.usualPrice > 0 && isUsualRetailerLabel(p.usualRetailer) &&
    normalizeRetailerName(p.usualRetailer) === normalizeRetailerName(shop);
}

function ProductDetail({ product: p, rows, offerStock, addToStock, openHistory, setOpenHistory,
  startEdit, deleteCatalog, verdictFor, offerPrice, setOfferPrice, savePrice, buyProduct, deletePrice, canBookPurchase = true, ready = true, t, formats, display, priceHistory, priceHistoryDate, packageCorrection, productStock, locations, productFreezerLayouts }) {
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [priceShop, setPriceShop] = useState(() => rows.find(r => offerPrice[p.id + '|' + r.shop])?.shop ?? null);
  const [purchaseShop, setPurchaseShop] = useState(null);
  const bookable = row => row.last && row.last.amountCents !== 0 &&
    (!p.normalizedProduct || !p.packSizeKnown || row.size === p.packSize);
  const availablePurchases = rows.filter(bookable);
  const canBuy = ready && canBookPurchase && (!p.normalizedProduct || p.normalizedProduct.stockUnit !== null);
  const needsManualReference = p.hasReferencePrice && !p.offerSnapshot;
  const recordAt = shop => {
    if (needsManualReference) { startEdit(p.id); return; }
    setPriceShop(shop);
    setPurchaseShop(null);
  };
  const selectedPurchase = availablePurchases.find(row => row.shop === purchaseShop);
  const history = [...(p.priceHistory || [])].reverse();
  const cheapest = Math.min(...rows.filter(r => r.last).map(r => r.last.price / r.size), Infinity);
  const selectedShop = rows.find(row => row.shop === priceShop)?.shop;
  const priceKey = p.id + '|' + selectedShop;
  const typed = parsePrice(offerPrice[priceKey]);
  return (
    <section className="card offer ux07-detail" aria-label={t('catalog.detail.label', { name: p.name })}>
      <div className="ux07-detail-head">
        <ProductIllustration name={p.name}/>
        <div className="ux07-grow"><h2>{p.name}</h2><p className="muted">{t('catalog.detail.packAndStock', { pack: display.pack(p), count: display.number(offerStock(p)) })}</p></div>
        <IconButton label={t('catalog.detail.edit')} disabled={!ready} onClick={() => startEdit(p.id)}><Pencil size={16}/></IconButton>
        <IconButton label={t('catalog.detail.delete')} disabled={!ready} onClick={() => deleteCatalog(p)}><Trash2 size={16}/></IconButton>
      </div>
      <CatalogProductSummary product={p} stock={productStock} locations={locations} freezerLayouts={productFreezerLayouts} showUnavailableUnitRate t={t} formats={formats}/>
      <h3 className="ux07-comparison-title"><Tag size={20} aria-hidden="true"/> {t('catalog.comparison.heading')} <span>{t('catalog.comparison.lastRecorded')}</span><Info size={18} aria-hidden="true"/></h3>
      <p className="muted ux07-price-note">{t('catalog.comparison.note')}</p>
      <div className="ux07-retailers">
        <table className="ux07-comparison-table" aria-label={t('catalog.comparison.label')} role="table">
          <thead><tr><th scope="col">{t('catalog.comparison.market')}</th><th scope="col">{t('catalog.comparison.packPrice')}</th><th scope="col">{t('catalog.comparison.unitPrice')}</th><th scope="col">{t('catalog.comparison.date')}</th><th scope="col">{t('catalog.comparison.rating')}</th><th scope="col">{t('catalog.comparison.actions')}</th></tr></thead>
          <tbody>{alphabetical(rows, formats.locale, row => row.shop, row => row.shop).map(({ shop, last, size, verdict }) => (
            <tr key={shop} data-best={Boolean(last && last.price / size === cheapest)}>
              <th scope="row">{shop}{usualRetailerMatches(p, shop) && <small className="ux07-usual-retailer">{t(p.usualEstimated ? 'catalog.detail.estimatedUsualShort' : 'catalog.detail.usualShort', { price: display.reference(p.usualPrice) })}</small>}</th>
              <td data-label={t('catalog.comparison.priceShort')}>{last ? <><strong>{display.eur(last.price)}</strong>{last.source === 'purchase' && <small>{t('catalog.detail.confirmedPurchase')}</small>}</> : <span className="muted">{t('catalog.comparison.noPrice')}</span>}</td>
              <td data-label={t('catalog.comparison.unitPrice')}>{last ? display.unitPrice(last.price, size, p.unit) : '–'}</td>
              <td data-label={t('catalog.comparison.date')}>{last ? formats.formatDate(last.date) : '–'}</td>
              <td data-label={t('catalog.comparison.rating')}>{last ? <PriceBadge verdict={verdict} t={t} best={last.price / size === cheapest}/> : '–'}</td>
              <td><div className="ux07-row-actions">
                <IconButton label={t('catalog.price.recordAt', { shop })} disabled={!ready} onClick={() => recordAt(shop)}><Pencil size={16}/></IconButton>
                <Button variant="ghost" className="icon-btn ui-icon-button" title={t('catalog.purchase.help')} aria-label={t('catalog.purchase.boughtAt', { shop })} disabled={!bookable({ last, size }) || !canBuy} onClick={() => buyProduct(p, shop, last)}><ShoppingCart size={16}/></Button>
              </div></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {needsManualReference && <p className="muted">{t('catalog.form.setUsualFirst')}</p>}
      <div className="ux07-actions ux07-detail-actions">
        <Button onClick={() => recordAt(selectedShop ? null : rows[0]?.shop ?? null)} disabled={!ready || !rows.length} aria-expanded={Boolean(selectedShop)}><Tag size={17}/> {t('catalog.price.record')}</Button>
        <Button variant="outline" disabled={!availablePurchases.length || !canBuy} aria-expanded={purchaseShop !== null} onClick={() => { setPurchaseShop(purchaseShop === null ? '' : null); setPriceShop(null); }}><ShoppingCart size={17}/> {t('catalog.purchase.bought')}</Button>
        <Button variant="outline" disabled={!ready} onClick={() => addToStock(p)}><Package size={17}/> {t('catalog.detail.addOne')}</Button>
        <Button variant="outline" aria-expanded={Boolean(openHistory[p.id])} onClick={() => setOpenHistory(o => ({ ...o, [p.id]: !o[p.id] }))}><History size={17}/> {t('catalog.history.toggle', { count: display.number(history.length) })}</Button>
      </div>
      {purchaseShop !== null && <div className="ux07-price-entry">
        <label>{t('catalog.purchase.shop')}<select value={purchaseShop} onChange={e => setPurchaseShop(e.target.value)}>
          <option value="">{t('catalog.purchase.selectShop')}</option>{alphabetical(availablePurchases, formats.locale, row => row.shop, row => row.shop).map(row => <option key={row.shop} value={row.shop}>{t('catalog.purchase.shopAndPrice', { shop: row.shop, price: display.eur(row.last.price) })}</option>)}
        </select></label>
        <Button disabled={!selectedPurchase || !canBuy} onClick={() => { if (selectedPurchase) buyProduct(p, selectedPurchase.shop, selectedPurchase.last); }}>{t('catalog.purchase.book')}</Button>
      </div>}
      {selectedShop && (
        <div className="ux07-price-entry">
          <label>{t('catalog.price.shop')}<select value={selectedShop} onChange={e => setPriceShop(e.target.value)}>{alphabetical(rows, formats.locale, row => row.shop, row => row.shop).map(r => <option key={r.shop} value={r.shop}>{r.shop}</option>)}</select></label>
          <label>{t('catalog.price.newPrice')}<input inputMode="decimal" placeholder={formats.formatNumber(0.89)} value={offerPrice[priceKey] || ''}
            onChange={e => setOfferPrice(o => ({ ...o, [priceKey]: e.target.value }))}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (ready && Number.isFinite(typed) && typed > 0) savePrice(p, selectedShop); } }}/></label>
          <Button variant="secondary" title={t('catalog.price.save')} disabled={!ready || !(Number.isFinite(typed) && typed > 0)} onClick={() => savePrice(p, selectedShop)}><Check size={15}/> {t('catalog.price.save')}</Button>
          <Button variant="ghost" onClick={() => setPriceShop(null)}>{t('catalog.price.close')}</Button>
        </div>
      )}
      {p.normalizedProduct && packageCorrection?.onSubmit && <Button variant="outline" disabled={packageCorrection.busy} aria-expanded={correctionOpen}
        onClick={() => setCorrectionOpen(value => !value)}>{t('purchasePackageCorrection.heading')}</Button>}
      {correctionOpen && packageCorrection?.onSubmit && <PurchasePackageCorrection product={p} {...packageCorrection} t={t} formats={formats}
        onCancel={() => setCorrectionOpen(false)}/>}
      {p.normalizedProduct && priceHistory !== undefined && <ProductPriceHistory key={p.id} product={p} observations={priceHistory} end={priceHistoryDate} t={t} formats={formats}/>}
      {openHistory[p.id] && <section className="ux07-history">
        <h3>{t('catalog.history.heading')}</h3>
        {p.normalizedProduct && <p className="muted">{t('priceAnalysis.manualHistoryHint')}</p>}
        {!history.length && <p className="muted">{t('catalog.history.empty')}</p>}
        {history.map((h, i) => <div key={i} className="ux07-retailer">
          <div className="ux07-grow"><b>{h.shop || '–'}</b><small>{t('catalog.history.dateAndUnitPrice', { date: formats.formatDate(h.date), price: display.unitPrice(h.price, h.size || p.packSize || 1, h.unit === 'pieces' ? 'Stk' : h.unit ?? p.unit) })}</small>
            {(!p.normalizedProduct || h.unit === (p.normalizedProduct.packUnit ?? 'pieces')) && <PriceBadge t={t} verdict={verdictFor(p, h.price, h.size || p.packSize || 1)}/>}</div>
          <strong>{display.eur(h.price)}</strong>
          <IconButton label={t('catalog.history.remove')} disabled={!ready} onClick={() => deletePrice(p, h)}><Trash2 size={14}/></IconButton>
        </div>)}
      </section>}
    </section>
  );
}

function CatalogProductEditor({ product, packageCorrection, renderFullEditor, formats, t, ...editProps }) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const savedProduct = packageCorrection?.data?.products?.find(candidate => candidate.id === product.id);
  const available = Boolean(product.normalizedProduct && savedProduct && packageCorrection?.data?.storageVersion === 2 &&
    packageCorrection.voided instanceof Set && packageCorrection.onSubmit);
  if (historyOpen && !available) setHistoryOpen(false);
  return <div className="ux07-catalog-editor">
    <div hidden={historyOpen && available}>
      {renderFullEditor && product.normalizedProduct ? renderFullEditor(product, {
        initiallyOpen:true,onCancel:editProps.onCancel,renderExtra:({pending})=>available&&
          <Button type="button" variant="outline" disabled={pending||packageCorrection.busy}
            onClick={()=>setHistoryOpen(true)}>{t('purchasePackageCorrection.editHistory')}</Button>
      }) : <EditForm {...editProps} t={t} renderActions={({ pending }) => available &&
        <Button type="button" variant="outline" disabled={pending || packageCorrection.busy}
          onClick={() => setHistoryOpen(true)}>{t('purchasePackageCorrection.editHistory')}</Button>}/>}
    </div>
    {historyOpen && available && <PurchasePackageCorrection product={product} {...packageCorrection} t={t} formats={formats}
      suggestedPackage={savedProduct} onCancel={() => setHistoryOpen(false)}/>}
  </div>;
}

export function OffersView({ initialSelectedId, initialPromotionId, catalogForm, setCatalogForm, locations, addCatalog, onScan, catalogCount,
  searchBox, catalogView, untrackedProducts = [], isEditing, cancelEdit, saveCatalog, shopsOf, lastPrice, offerStock,
  addToStock, openHistory, setOpenHistory, startEdit, deleteCatalog, verdictFor, offerPrice, setOfferPrice,
  savePrice, buyProduct, deletePrice, renderFullEditor, normalizedData, normalizedOffersReady = true, priceHistory, priceHistoryDate, flyerConfirmedData, onNormalizedPurchase, promotions, packageCorrection, productStock, productFreezerLayouts, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  const display = catalogPresentation(t, formats);
  const ready = !normalizedData || normalizedOffersReady;
  const retailers = normalizedData?.retailers ?? [];
  // Both panels remain mounted so changing presentation mode never discards edits,
  // ongoing flyer reads, reviewed evidence, or purchase drafts.
  const [mode, setMode] = useState(initialPromotionId ? 'promotions' : 'tracking');
  const [formOpen, setFormOpen] = useState(() => Boolean(catalogForm.ean || catalogForm.name || catalogForm.usual || catalogForm.size || catalogForm.target));
  const [selectedId, setSelectedId] = useState(initialSelectedId ?? null);
  const [filter, setFilter] = useState('all');
  const [purchaseDraft, setPurchaseDraft] = useState(null);
  const [flyerCorrection, setFlyerCorrection] = useState(null);
  const [flyerReferenceRevision, setFlyerReferenceRevision] = useState(0);
  const flyerReferencesBlocked = flyerCorrection && (flyerCorrection.pending ||
    hasOldCorrectedFlyerEvidence(flyerConfirmedData,flyerCorrection.request));
  if (flyerCorrection && !flyerReferencesBlocked) setFlyerCorrection(null);
  const guardedPackageCorrection = packageCorrection?.onSubmit ? {...packageCorrection,onSubmit:async request=>{
    setFlyerCorrection({request,pending:true});
    setFlyerReferenceRevision(value=>value+1);
    try {
      const accepted=await packageCorrection.onSubmit(request);
      setFlyerCorrection(accepted===false?null:{request,pending:false});
      return accepted;
    } catch (error) {
      setFlyerCorrection(null);
      throw error;
    }
  }} : packageCorrection;
  const startPurchase = (product, shop, observation) => {
    if (!normalizedData) return buyProduct(product, shop, observation);
    const draft = normalizedOfferPurchaseDraft(product, shop, observation);
    if (draft) setPurchaseDraft({ householdId: normalizedData.householdId, draft });
  };
  const activePurchase = normalizedData && purchaseDraft?.householdId === normalizedData.householdId ? purchaseDraft.draft : null;
  const entries = catalogView.map(product => {
    const rows = getRows(product, shopsOf, lastPrice, verdictFor);
    return { product, rows, offer: rows.some(r => r.verdict && r.verdict.kind !== 'bad'), target: rows.some(r => r.verdict?.kind === 'good') };
  });
  const visible = alphabetical(entries.filter(e => filter === 'all' || e[filter]), formats.locale, entry => entry.product.name, entry => entry.product.id);
  const editingUntracked = untrackedProducts.find(product => product.id === selectedId && isEditing(product.id));
  const selected = editingUntracked ? { product: editingUntracked, rows: [] }
    : visible.find(e => e.product.id === selectedId) ?? entries.find(e => filter === 'all' || e[filter]);
  const formVisible = formOpen;
  const openForm = () => {
    setCatalogForm(previous => ({ ...previous, defaultLocationId: effectiveLocationId(previous.defaultLocationId, locations) }));
    setFormOpen(true);
  };
  return (
    <div className="ux07-offers">
      <div className="page-title ux07-title">
        <div><p className="eyebrow">{t('catalog.heading.eyebrow')}</p><h1>{t('catalog.heading.title')}</h1><p>{t('catalog.heading.description')}</p></div>
      </div>
      <div className="ux07-mode-toolbar">
      <div className="ux07-modes" role="group" aria-label={t('catalog.mode.label')}>
        <Button type="button" variant={mode === 'tracking' ? 'secondary' : 'outline'} aria-pressed={mode === 'tracking'} onClick={() => setMode('tracking')}>
          {t('catalog.mode.tracking')}
        </Button>
        <Button type="button" variant={mode === 'promotions' ? 'secondary' : 'outline'} aria-pressed={mode === 'promotions'} onClick={() => setMode('promotions')}>
          {t('catalog.mode.promotions')}
        </Button>
      </div>
        <div className="ux07-actions" hidden={mode !== 'tracking'}>
          <Button aria-expanded={formVisible} onClick={() => formOpen ? setFormOpen(false) : openForm()}><Plus size={16}/> {t('catalog.heading.product')}</Button>
          <Button variant="outline" onClick={() => { openForm(); onScan(); }}><ScanLine size={16}/> {t('catalog.heading.scan')}</Button>
        </div>
      </div>
      <section className="ux07-mode-panel" aria-label={t('catalog.mode.tracking')} hidden={mode !== 'tracking'}>
      <p className="ux07-mode-explanation">{t('catalog.mode.trackingHint')} {t('promotions.historicalHint')}</p>
      {!ready && <p className="muted" role="status">{t('catalog.validation.normalizedUnavailable')}</p>}
      {ready && normalizedData && priceHistory === null && <p className="muted" role="status">{t('priceAnalysis.unavailable')}</p>}
      {activePurchase && onNormalizedPurchase && <NormalizedPurchaseForm key={activePurchase.id}
        data={normalizedData} initialDraft={activePurchase} t={t} formats={formats}
        onCancel={() => setPurchaseDraft(null)} onSubmit={async request => {
          const accepted = await onNormalizedPurchase(request);
          if (accepted === false) throw new Error(t('spending.validation.failed'));
          setPurchaseDraft(null);
        }}/>}
      {formVisible && untrackedProducts.length > 0 && <div className="form-card card">
        <label>{t('catalog.form.existingProduct')}<select value="" disabled={!ready} onChange={event => {
          if (!event.target.value) return;
          setSelectedId(event.target.value);
          startEdit(event.target.value);
          setFormOpen(false);
        }}><option value="">{t('catalog.form.chooseExisting')}</option>
          {alphabetical(untrackedProducts, formats.locale).map(p =>
            <option key={p.id} value={p.id}>{p.name} · {display.pack(p)}</option>)}
        </select></label>
      </div>}
      {formVisible && <CatalogForm catalogForm={catalogForm} setCatalogForm={setCatalogForm} locations={locations} addCatalog={addCatalog} ready={ready} normalized={Boolean(normalizedData)} retailers={retailers} t={t} formats={formats}/>}
      <div className="ux07-offers-grid">
        <section className="card ux07-catalog" aria-label={t('catalog.list.label')}>
          <h2>{t('catalog.list.heading', { count: display.number(catalogCount) })}</h2>
          {searchBox(t('catalog.list.search'), t)}
          <div className="ux07-filters" role="group" aria-label={t('catalog.filter.label')}>
            {filters.map(f => <Button key={f.id} variant={filter === f.id ? 'secondary' : 'outline'} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{t(f.label, { count: display.number(entries.filter(e => f.id === 'all' || e[f.id]).length) })}</Button>)}
          </div>
          {!visible.length && <p role="status" className="muted">{t('catalog.list.empty')}</p>}
          <div className="ux07-product-list" tabIndex={0} role="group" aria-label={t('catalog.list.items')}>
            {visible.map(({ product: p }) => <button key={p.id} type="button" className="ux07-product" data-notification-offer={encodeURIComponent(p.id)} aria-pressed={selected?.product.id === p.id} onClick={() => { if (selected?.product.id !== p.id) cancelEdit(); setSelectedId(p.id); }}>
              <ProductIllustration name={p.name}/>
              <span className="ux07-grow"><b>{p.name}</b><small>{display.pack(p)}</small><small className="ux07-product-prices">{t(p.usualEstimated ? 'catalog.detail.estimatedUsualShort' : 'catalog.detail.usualShort', { price: display.reference(p.usualPrice) })} <span>{t('catalog.detail.targetShort', { price: display.reference(p.targetPrice) })}</span></small><UsualRetailer product={p} t={t}/>{p.lastPaid && <small>{paidSummary(p.lastPaid, p.lastPaidComparable, t, display)}</small>}<span className="ux07-stock-pill" data-empty={offerStock(p) <= 0}><Package size={13} aria-hidden="true"/> {t('catalog.detail.stock', { count: display.number(offerStock(p)) })}</span></span>
              <ChevronRight size={16} aria-hidden="true"/>
            </button>)}
          </div>
        </section>
        {selected && (isEditing(selected.product.id) ? <CatalogProductEditor key={selected.product.id} product={selected.product} renderFullEditor={renderFullEditor} packageCorrection={packageCorrection} formats={formats} fields={catalogFields(locations, t, retailers, normalizedData ? selected.product.offerSnapshot?.usualRetailer : selected.product.usualRetailer).filter(([field]) => normalizedData ? field !== 'bestPrice' && (field !== 'preparedYieldLiters' || selected.product.normalizedProduct?.packUnit === 'g') : !['averageItemGrams','preparedYieldLiters'].includes(field))} t={t} initial={{ ...selected.product,
          ...(normalizedData ? {
            preparedYieldLiters: preparedLitersForPack(selected.product.normalizedProduct) ?? '',
            usualPrice: selected.product.offerSnapshot?.usualCents > 0 ? selected.product.offerSnapshot.usualCents / 100 : '',
            usualRetailer: selected.product.offerSnapshot?.usualRetailer ?? '',
            targetPrice: selected.product.offerSnapshot?.targetCents > 0 ? selected.product.offerSnapshot.targetCents / 100 : ''
          } : {}),
          defaultLocationId: normalizedData ? selected.product.defaultLocationId ?? '' : legacyLocationId(locations, selected.product.defaultLocation), packSize: selected.product.packSizeKnown === false ? '' : selected.product.packSize }} extra={normalizedData ? <><p className="muted">{t('catalog.form.averageItemGramsHint')}</p>{selected.product.normalizedProduct?.packUnit==='g' && <p className="muted">{t('catalog.form.preparedYieldHint')}</p>}{!selected.product.offerSnapshot && <p className="muted">{t('catalog.form.metadataWithoutPrice')}</p>}</> : null}
          busy={!ready} onCancel={cancelEdit} onSave={f => saveCatalog(selected.product.id, f)}/> :
          <ProductDetail key={selected.product.id} product={selected.product} rows={selected.rows} offerStock={offerStock} addToStock={addToStock} openHistory={openHistory} setOpenHistory={setOpenHistory} startEdit={startEdit} deleteCatalog={deleteCatalog} verdictFor={verdictFor} offerPrice={offerPrice} setOfferPrice={setOfferPrice} savePrice={savePrice} buyProduct={startPurchase} canBookPurchase={!normalizedData || Boolean(onNormalizedPurchase)} ready={ready} deletePrice={deletePrice} t={t} formats={formats} display={display} priceHistory={priceHistory} priceHistoryDate={priceHistoryDate} packageCorrection={guardedPackageCorrection} productStock={productStock} locations={locations} productFreezerLayouts={productFreezerLayouts}/>)}
      </div>
      </section>
      <section className="ux07-mode-panel" aria-label={t('catalog.mode.promotions')} hidden={mode !== 'promotions'}>
        <p className="ux07-mode-explanation">{t('catalog.mode.promotionsHint')}</p>
        {!promotions && <p className="muted">{t('catalog.mode.localPromotions')}</p>}
      <FlyerImportReview key={'flyer:' + (normalizedData?.householdId ?? 'local')} confirmed={flyerReferencesBlocked?null:flyerConfirmedData} timeline={flyerReferencesBlocked?null:priceHistory} referenceRevision={flyerReferenceRevision} today={priceHistoryDate} t={t} formats={formats}/>
      {promotions && <ActivePromotions key={'promotions:' + normalizedData.householdId} promotions={promotions.connection} rows={promotions.rows}
        products={promotions.products} categories={normalizedData.categories} today={promotions.today} busy={promotions.busy}
        onAdd={promotions.onAdd} initialProductId={selected?.product.id} t={t} formats={formats}/>}
      </section>
    </div>
  );
}
