import { alphabetical, alphabeticalLabels } from '../../utils/alphabetical.js';
import { useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { catalogCents } from './normalizedOffers.js';
import { catalogPresentation } from './catalogPresentation.js';
import { validPromotion, promotionUnitPrice } from './activePromotions.js';
import { canonicalPackageMeasure, comparablePackagePrice } from '../../domain/packageMeasure.js';
import './activePromotions.css';

const blank = (date, productId) => ({ id:crypto.randomUUID(), revision:0, productId, shop:'', price:'', size:'', unit:'g', date, validFrom:date, validUntil:'', source:'', active:true });
const unitLabel = (unit,t) => unit === 'pieces' ? t('shopping.row.pieces') : unit;
const rateLabel = (row,t,formats) => t('priceAnalysis.rate',{amount:formats.formatEur(promotionUnitPrice(row)/100),unit:t('priceAnalysis.'+ (row.unit==='g'?'kg':row.unit==='ml'?'l':'piece'))});
const fromRow = row => ({ ...row, price: String(row.amountCents / 100), size: String(row.size) });

function PromotionForm({ draft, setDraft, products, today, save, busy, onCancel, t, formats }) {
  const [error,setError] = useState(false);
  const set = key => event => setDraft(previous => ({ ...previous, [key]:event.target.value }));
  const submit = async event => {
    event.preventDefault();
    const measure = canonicalPackageMeasure(draft.size, draft.unit);
    if (!measure) { setError(true); return; }
    const value = { ...draft, shop:draft.shop.trim(), source:draft.source.trim(),
      amountCents:catalogCents(draft.price), ...measure };
    if (!validPromotion(value) || value.date > today) { setError(true); return; }
    setError(!(await save(value)));
  };
  const priceRate = comparablePackagePrice(catalogCents(draft.price), draft.size, draft.unit);
  return <form className="promotion-form" onSubmit={submit}>
    <h3>{t(draft.revision ? 'promotions.edit' : 'promotions.create')}</h3>
    <div className="promotion-fields">
      <label>{t('promotions.product')}<select required value={draft.productId} onChange={event => {
        const product = products.find(p => p.id === event.target.value);
        setDraft(previous => ({ ...previous, productId:event.target.value, unit:product?.normalizedProduct?.packUnit ?? 'g',
          size:String(product?.normalizedProduct?.packSize ?? '') }));
      }}><option value="">{t('promotions.selectProduct')}</option>{products.map(product => <option key={product.id} value={product.id}>{product.name}</option>)}</select></label>
      <label>{t('promotions.retailer')}<input required maxLength={120} value={draft.shop} onChange={set('shop')}/></label>
      <label>{t('promotions.packPrice')}<input required inputMode="decimal" value={draft.price} onChange={set('price')}/></label>
      <label>{t('promotions.packSize')}<input required type="number" min="0.000001" step="any" value={draft.size} onChange={set('size')}/></label>
      <label>{t('promotions.unit')}<select value={draft.unit} onChange={set('unit')}><option>g</option><option>kg</option><option>ml</option><option>l</option><option value="pieces">{t('shopping.row.pieces')}</option></select></label>
      <label>{t('promotions.observed')}<input required type="date" max={today} value={draft.date} onChange={set('date')}/></label>
      <label>{t('promotions.validFrom')}<input required type="date" value={draft.validFrom} onChange={set('validFrom')}/></label>
      <label>{t('promotions.validUntil')}<input required type="date" min={draft.validFrom} value={draft.validUntil} onChange={set('validUntil')}/></label>
      <label>{t('promotions.source')}<input required maxLength={300} value={draft.source} onChange={set('source')}/></label>
    </div>
    {priceRate && <p className="muted">{t('spending.quick.rateHint', { rate: t('priceAnalysis.rate', { amount: formats.formatEur(priceRate.unitCents / 100), unit: t('priceAnalysis.' + priceRate.unit) }) })}</p>}
    <p className="muted">{t('promotions.sourceHint')}</p>
    {error && <p role="alert">{t('promotions.saveFailed')}</p>}
    <div className="promotion-actions"><Button type="submit" disabled={busy}>{t('promotions.save')}</Button><Button type="button" variant="outline" onClick={onCancel}>{t('promotions.cancel')}</Button></div>
  </form>;
}

function PromotionCard({ row, onEdit, save, onAdd, busy, t, formats, display }) {
  const [packages,setPackages] = useState('1');
  const [error,setError] = useState(false);
  const [added,setAdded] = useState(false);
  const count = Number(packages);
  const validCount = Number.isInteger(count) && count >= 1 && count <= 1000;
  const add = async () => {
    setError(false);
    const ok = await onAdd({ id:row.id, revision:row.revision, packages:count });
    setAdded(ok);
    setError(!ok);
  };
  const deactivate = async () => { setError(!(await save({ ...row, active:false }))); };
  return <li className="promotion-card" tabIndex={-1} data-notification-promotion={encodeURIComponent(row.id)} data-current={row.current}>
    <div className="promotion-card-title"><h3>{row.product.name}</h3><span className="promotion-badge">{t(row.current?'promotions.current':'promotions.inactive')}</span></div>
    <p><b>{row.shop}</b> · <strong>{display.eur(row.amountCents/100)}</strong> / {display.number(row.size)} {unitLabel(row.unit,t)} · {rateLabel(row,t,formats)}</p>
    <small>{t('promotions.dates', { from:formats.formatDate(row.validFrom), until:formats.formatDate(row.validUntil) })} · {t('promotions.observation',{date:formats.formatDate(row.date)})}</small>
    <small>{t('promotions.sourceLabel',{source:row.source})}</small>
    <div className="promotion-reasons">
      {row.listed && <span>{t('promotions.listed')}</span>}
      {row.low && <span>{t('promotions.lowStock')}</span>}
      {!row.need && <span>{t('promotions.noNeed')}</span>}
      {row.belowTarget && <span>{t('promotions.belowTarget')}</span>}
      {!row.compatible && <span>{t('promotions.incompatible')}</span>}
      {row.compatible && !row.belowTarget && <span>{t(row.targetKnown?'promotions.noTargetMatch':'promotions.targetUnknown')}</span>}
      <span>{row.stockCount === null ? t('promotions.stockUnknown') : t('promotions.stock',{count:display.number(row.stockCount)})}</span>
      {row.stockAmountKind !== 'unknown' && <span>{t('promotions.stockAmount.'+row.stockAmountKind,{amount:display.number(row.stockAmount),unit:row.stockAmountUnit==='Stk'?t('shopping.row.pieces'):row.stockAmountUnit})}</span>}
    </div>
    {row.current && row.compatible && !row.low && !row.listed && !row.ambiguous && !added && <div className="promotion-actions">
      <label>{t('promotions.packages')}<input aria-label={t('promotions.packages')} type="number" min="1" max="1000" step="1" value={packages} onChange={e=>setPackages(e.target.value)}/></label>
      <Button disabled={busy || !validCount} onClick={add}>{t('promotions.addShopping')}</Button>
    </div>}
    {row.ambiguous && <small>{t('promotions.ambiguous')}</small>}
    {added && <small role="status">{t('promotions.added')}</small>}
    {error && <small role="alert">{t('promotions.saveFailed')}</small>}
    <div className="promotion-actions"><Button variant="outline" disabled={busy} onClick={()=>onEdit(row)}>{t('promotions.edit')}</Button>
      {row.active && <Button variant="ghost" disabled={busy} onClick={deactivate}>{t('promotions.deactivate')}</Button>}</div>
  </li>;
}

export function ActivePromotions({ promotions, rows, products, categories, today, busy, onAdd, initialProductId, t, formats }) {
  const [draft,setDraft] = useState(null);
  const [filter,setFilter] = useState('current');
  const [retailer,setRetailer] = useState('');
  const [category,setCategory] = useState('');
  const sorted = alphabetical(products, formats.locale);
  const display = catalogPresentation(t, formats);
  const selectedRetailer = rows.some(row=>row.shop===retailer) ? retailer : '';
  const selectedCategory = categories.some(c=>c.id===category) || category==='unclassified' ? category : '';
  const visible = rows.filter(row => (!selectedRetailer || row.shop===selectedRetailer) &&
    (!selectedCategory || (selectedCategory==='unclassified' ? !row.product.categoryId : row.product.categoryId===selectedCategory)) &&
    (filter==='current'?row.current:filter==='needed'?row.current&&row.need:filter==='target'?row.current&&row.belowTarget:!row.current));
  const openNew=()=> {
    const product=sorted.find(p=>p.id===initialProductId);
    setDraft({ ...blank(today,product?.id??''), size:String(product?.normalizedProduct?.packSize??''), unit:product?.normalizedProduct?.packUnit??'g' });
  };
  const save = async row => {
    const ok=await promotions.save(row);
    if(ok)setDraft(null);
    return ok;
  };
  return <section className="card active-promotions" aria-label={t('promotions.heading')}>
    <div className="promotion-card-title"><h2>{t('promotions.heading')}</h2><Button disabled={!promotions.ready || busy || promotions.saving || !products.length} onClick={openNew}>{t('promotions.create')}</Button></div>
    <p className="muted">{t('promotions.hint')}</p>
    {!promotions.ready && <p role="status">{t('promotions.unavailable')} <Button variant="outline" onClick={promotions.retry}>{t('promotions.retry')}</Button></p>}
    {draft && <PromotionForm key={draft.id??'new'} draft={draft} setDraft={setDraft} products={sorted} today={today} save={save} busy={busy||promotions.saving||!promotions.ready} onCancel={()=>setDraft(null)} t={t} formats={formats}/>}
    <div className="promotion-fields">
      <label>{t('promotions.filter')}<select value={filter} onChange={e=>setFilter(e.target.value)}>
        {['current','needed','target','past'].map(value=><option key={value} value={value}>{t('promotions.filters.'+value)}</option>)}
      </select></label>
      <label>{t('promotions.retailer')}<select value={selectedRetailer} onChange={e=>setRetailer(e.target.value)}><option value="">{t('promotions.all')}</option>
        {alphabeticalLabels(new Set(rows.map(r=>r.shop)), formats.locale).map(shop=><option key={shop}>{shop}</option>)}</select></label>
      <label>{t('promotions.category')}<select value={selectedCategory} onChange={e=>setCategory(e.target.value)}><option value="">{t('promotions.all')}</option>
        <option value="unclassified">{t('promotions.unclassified')}</option>{alphabetical(categories, formats.locale).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    </div>
    {promotions.ready && !visible.length && <p role="status">{t('promotions.empty')}</p>}
    {promotions.ready && <ul className="promotion-list">{visible.map(row=><PromotionCard key={row.id+':'+row.revision} row={row} onEdit={p=>setDraft(fromRow(p))} save={save} onAdd={onAdd} busy={busy||promotions.saving} t={t} formats={formats} display={display}/>)}</ul>}
  </section>;
}
