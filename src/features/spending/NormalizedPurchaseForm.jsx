import { alphabetical } from '../../utils/alphabetical.js';
import { useAppLocale } from '../../i18n/appLocale.js';
import { receiptValidationMessage } from '../receipts/receiptValidationMessage.js';
import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { prepareNormalizedPurchase } from '../../domain/receipts/normalizedPurchaseInput.js';
import { canonicalPackageMeasure, comparablePackagePrice } from '../../domain/packageMeasure.js';
import { selectNormalizedLocationOptions } from '../../domain/normalizedHousehold.js';
import { groupKitchenLocationOptions } from '../../domain/kitchenLocationPresentation.js';
import { isGenericRetailerName, resolveRetailer } from '../../domain/retailerAliases.js';

import { getReceiptProductCandidates, isCurrentReceiptSuggestion, prefillReceiptLine, receiptProductAssignment, receiptPackageSuggestion } from './receiptProductQuickEntry.js';
import { BarcodeScanner } from '../inventory/BarcodeScanner.jsx';
import { lookupEan } from '../../services/openFoodFacts.js';

const packageLabels = {
  packages: 'spending.unit.packages',
  cans: 'spending.unit.cans',
  jars: 'spending.unit.jars',
  bags: 'spending.unit.bags',
  pieces: 'spending.unit.pieces',
  cartons: 'spending.unit.cartons'
};

const newLine = () => ({ id: crypto.randomUUID(), description: '', amount: '', destination: 'expense', productId: '', locationId: '', packageCount: '1', packSize: '', packUnit: '', stockUnit: 'packages', ean: '', onOffer: '' });
// A purchased weight belongs to the receipt line, not the mutable catalog
// default. Preserve recognized/explicit values (including old resumed drafts).
function existingPackageMetadata(line, product) {
  const explicit = line.packMetadataSource && line.packMetadataSource !== 'product-default';
  if (explicit || (!line.packMetadataSource && ((line.packSize !== '' && line.packSize != null) || line.packUnit))) return {};
  return { packSize: product?.packSize ?? '', packUnit: product?.packUnit ?? '', packMetadataSource: 'product-default' };
}
function cents(value, t, allowNegative = false) {
  const text = String(value).trim().replace(',', '.');
  if (!(allowNegative ? /^-?\d+(\.\d{1,2})?$/ : /^\d+(\.\d{1,2})?$/).test(text)) throw new Error(t('spending.validation.invalidAmount'));
  const [whole, fraction = ''] = text.replace(/^-/, '').split('.');
  const result = (Number(whole) * 100 + Number(fraction.padEnd(2, '0'))) * (text.startsWith('-') ? -1 : 1);
  if (!Number.isSafeInteger(result)) throw new Error(t('spending.validation.invalidAmount'));
  return result;
}

// UI readiness only: the existing purchase validator is still authoritative.
function receiptLineIssues(line, {data,store,locations,candidates,lineCents,discountCents}) {
  const issues=[];
  if(!String(line.description ?? '').trim()) issues.push('description');
  try {
    const amount=lineCents(line);
    if((line.invoiceAdjustment==='deposit-return' && amount>0) || discountCents(line)>amount && !line.invoiceAdjustment) issues.push('amount');
  } catch { issues.push('amount'); }
  if(line.invoiceAdjustment){
    if(line.destination!=='expense' || !['deposit-charge','deposit-return','delivery-fee'].includes(line.invoiceAdjustment))issues.push('destination');
    return issues;
  }
  if(!['expense','existing','new'].includes(line.destination)) issues.push('destination');
  if(line.destination==='existing'){
    if(!data.products.some(product=>product.id===line.productId) || !isCurrentReceiptSuggestion(line,store,data)) issues.push('product');
  }
  if(line.destination==='new' && !line.allowNewVariant && candidates(line).length) issues.push('product');
  if(['existing','new'].includes(line.destination)){
    if(!locations.some(location=>location.id===line.locationId)) issues.push('location');
    const count=Number(line.packageCount);
    const measure=canonicalPackageMeasure(line.packSize,line.packUnit);
    if(!Number.isSafeInteger(count) || count<1) issues.push('quantity');
    if(!measure || (Number.isSafeInteger(count) && count>0 && measure.size*count>Number.MAX_SAFE_INTEGER)) issues.push('package');
  }
  return issues;
}

// Open actual unresolved lines on first display and when evidence becomes
// newly invalid. Do not close a user's open editor as they type the last
// missing value, or reopen a manually collapsed unchanged issue.
function ReceiptLineDetails({issues,summary,children}){
  const key=issues.join(',');
  const ref=useRef(null);
  const former=useRef(null);
  useLayoutEffect(()=>{
    if(ref.current && key && key!==former.current)ref.current.open=true;
    former.current=key;
  },[key]);
  return <details ref={ref} className="receipt-line-fields">
    <summary>{summary}</summary>{children}
  </details>;
}

export function NormalizedPurchaseForm({ data, initialDraft, resumeDraft, onDraftChange, onSubmit, onCancel, compactReceipt = false, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  const restored = resumeDraft?.id && resumeDraft.id === initialDraft?.id ? resumeDraft : null;
  const [id] = useState(() => initialDraft?.id ?? crypto.randomUUID());
  const [date, setDate] = useState(restored?.date ?? initialDraft?.date ?? new Date().toLocaleDateString('sv-SE'));
  const [store, setStore] = useState(restored?.store ?? initialDraft?.store ?? '');
  const [retailerId] = useState(() => restored?.retailerId ?? `retailer-${crypto.randomUUID()}`);
  const [selectedRetailerId, setSelectedRetailerId] = useState(restored?.selectedRetailerId ?? '');
  const [allowDuplicate, setAllowDuplicate] = useState(restored?.allowDuplicate ?? false);
  const [confirmed, setConfirmed] = useState(restored?.confirmed ?? false);
  const [coupon, setCoupon] = useState(restored?.coupon ?? initialDraft?.coupon ?? '0');
  const [lines, setLines] = useState(() => restored?.lines ?? (initialDraft?.lines && compactReceipt
    ? initialDraft.lines.map(line => prefillReceiptLine(line, initialDraft.store, data))
    : initialDraft?.lines ?? [newLine()]));
  const [scanLineId, setScanLineId] = useState(null);
  const [barcodeStatus, setBarcodeStatus] = useState(null);
  const barcodeRequest = useRef(0);
  const discounts = initialDraft?.discounts ?? [];
  const invoice = initialDraft?.invoice;
  const lineCents = line => cents(line.amount, t, Boolean(invoice && line.invoiceAdjustment === 'deposit-return'));
  const [discountTargets, setDiscountTargets] = useState(() => new Map(restored?.discountTargets ?? []));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [advancedLines, setAdvancedLines] = useState(() => new Set((restored?.lines ?? initialDraft?.lines ?? []).filter(line => line.ean || line.onOffer || line.stockUnit !== 'packages').map(line => line.id)));
  const submitting = useRef(false);
  const [expectedTotal, setExpectedTotal] = useState(restored?.expectedTotal ?? initialDraft?.expectedTotal ?? '');
  // Propagate edits before paint so a phone lock cannot skip a passive effect.
  useLayoutEffect(() => {
    onDraftChange?.({ id, date, store, retailerId, selectedRetailerId, allowDuplicate, confirmed, coupon,
      lines, discountTargets: [...discountTargets], expectedTotal });
  }, [onDraftChange, id, date, store, retailerId, selectedRetailerId, allowDuplicate, confirmed, coupon, lines, discountTargets, expectedTotal]);
  const locationGroups = groupKitchenLocationOptions(selectNormalizedLocationOptions(data), data.kitchenLayouts?.[0], t('inventory.location.other'), formats.locale);
  const locations = locationGroups.flatMap(group => group.options);
  let balance = null;
  if (initialDraft) {
    try {
      const net = lines.reduce((sum, line) => sum + lineCents(line), 0) - cents(coupon, t) -
        discounts.reduce((sum, discount) => sum + cents(discount.amount, t), 0);
      balance = { net, remaining: cents(expectedTotal, t) - net };
    } catch { /* Incomplete inputs are reviewed on submission. */ }
  }
  const change = (id, patch) => setLines(previous => previous.map(line => line.id === id ? { ...line, ...patch } : line));
  const candidates = line => getReceiptProductCandidates(line, store, data);
  const discountCents=line=>discounts.filter(item=>discountTargets.get(item.id)===`line:${line.id}`).reduce((sum,item)=>sum+cents(item.amount,t),0);
  const reviewIssues=compactReceipt ? lines.map(line=>receiptLineIssues(line,{data,store,locations,candidates,lineCents,discountCents})) : [];
  const unresolvedCount=reviewIssues.filter(issues=>issues.length>0).length;
  const unresolvedDiscounts=compactReceipt ? discounts.filter(discount=>{
    const target=discountTargets.get(discount.id);
    if(target==='coupon'){try{cents(discount.amount,t);return false;}catch{return true;}}
    const line=lines.find(line=>target===`line:${line.id}` && !line.invoiceAdjustment);
    if(!line)return true;
    try{
      const assigned=discountCents(line);
      return assigned>lineCents(line);
    }catch{return true;}
  }).length : 0;
  function assign(line, destination, origin) {
    const clearDefault = destination === 'new' && line.packMetadataSource === 'product-default';
    const suggestion = compactReceipt && destination === 'new' && (clearDefault || (!line.packSize && !line.packUnit))
      ? receiptPackageSuggestion(line.description) : {};
    const resetDefault = clearDefault ? { packSize: '', packUnit: '', packMetadataSource: null } : {};
    change(line.id, { destination, suggestedProductId: null, allowNewVariant: false, productId: '', locationId: compactReceipt && destination === 'new' && locations.length === 1 ? locations[0].id : '', ...resetDefault, ...suggestion, ...(suggestion.packSize ? { packMetadataSource: 'receipt-name' } : {}) });
    if (compactReceipt && ['existing','new'].includes(destination)) {
      const details = origin.closest('fieldset')?.querySelector('details');
      if (details) details.open = true;
    }
  }
  function linkExisting(line, product) {
    change(line.id, { ...receiptProductAssignment(line, product, data), suggestedProductId: null });
  }
  async function useBarcode(raw) {
    const id = scanLineId;
    setScanLineId(null);
    const ean = String(raw ?? '').trim();
    const line = lines.find(item => item.id === id && item.destination === 'new');
    if (!line || !/^\d{8,14}$/.test(ean)) {
      setBarcodeStatus({ id, key: 'barcodeInvalid' });
      return;
    }
    const request = ++barcodeRequest.current;
    const known = data.products.find(product => product.ean === ean);
    if (known) {
      change(id, { ...receiptProductAssignment(line, known, data), ean, suggestedProductId: null });
      setBarcodeStatus({ id, key: 'barcodeKnown' });
      return;
    }
    change(id, { ean, allowNewVariant: false });
    setBarcodeStatus({ id, key: 'barcodeLooking' });
    const info = await lookupEan(ean);
    if (request !== barcodeRequest.current) return;
    const measure = canonicalPackageMeasure(info?.size, info?.unit === 'Stk' ? 'pieces' : info?.unit);
    setBarcodeStatus({ id, key: measure ? 'barcodeFound' : 'barcodeMissing' });
    if (!measure) return;
    setLines(previous => previous.map(current => current.id === id && current.destination === 'new' && current.ean === ean &&
      !current.packMetadataSource && !current.packSize && !current.packUnit
      ? { ...current, packSize: String(measure.size), packUnit: measure.unit, packMetadataSource: 'barcode' }
      : current));
  }
  async function submit(event) {
    event.preventDefault();
    if (submitting.current) return;
    if (compactReceipt && lines.some(line => !isCurrentReceiptSuggestion(line, store, data))) {
      setError(t('spending.quick.changedMatch'));
      return;
    }
    if (compactReceipt && lines.some(line => line.destination === 'new' && !line.allowNewVariant && candidates(line).length)) {
      setError(t('spending.quick.possibleDuplicate'));
      return;
    }
    submitting.current = true;
    setError('');
    setBusy(true);
    try {
      const newProducts = [];
      const prepared = lines.map(line => {
        if (!['expense', 'existing', 'new'].includes(line.destination)) throw new Error(t('spending.validation.lineDestination'));
        const base = { id: line.id, description: line.description, amountCents: lineCents(line) };
        if (line.invoiceAdjustment) {
          if (!invoice || line.destination !== 'expense') throw new Error(t('receipts.invoice.adjustment'));
          return { ...base, invoiceAdjustment:line.invoiceAdjustment };
        }
        if (line.destination === 'expense') return base;
        // The line UUID also gives the new master record a stable identity across retries.
        const productId = line.destination === 'new' ? `product-${line.id}` : line.productId;
        if (line.destination === 'new') newProducts.push({ id: productId, name: line.description.trim(), ean: line.ean.trim(), categoryId: null, stockUnit: line.stockUnit });
        const measure = canonicalPackageMeasure(line.packSize, line.packUnit);
        if (!measure) throw new Error(t('spending.validation.invalidPackageMeasure'));
        return { ...base, productId, locationId: line.locationId || null, packageCount: Number(line.packageCount), packSize: measure.size, packUnit: measure.unit, onOffer: line.onOffer === '' ? null : line.onOffer === 'yes' };
      });
      let couponCents = cents(coupon, t);
      const positions = new Map(prepared.map(line => [`line:${line.id}`, line]));
      for (const discount of discounts) {
        const target = discountTargets.get(discount.id);
        const amountCents = cents(discount.amount, t);
        if (target === 'coupon') {
          couponCents += amountCents;
          continue;
        }
        const position = positions.get(target);
        if (!position || position.invoiceAdjustment) throw new Error(t('spending.validation.discountDestination'));
        if (amountCents > position.amountCents) throw new Error(t('spending.validation.discountExceedsLine'));
        // Apply to a fresh copy at submit, never to the editable receipt evidence.
        position.amountCents -= amountCents;
        if (position.productId) position.onOffer = true;
      }
      const totalCents = prepared.reduce((sum, line) => sum + line.amountCents, 0) - couponCents;
      if (initialDraft && cents(expectedTotal, t) !== totalCents) throw new Error(t('spending.validation.totalMismatch'));
      const known = isGenericRetailerName(store) ? null : resolveRetailer(data.retailers, store);
      const request = prepareNormalizedPurchase({ id, date, store, retailerId: known?.id ?? (selectedRetailerId || retailerId), allowDuplicate: invoice ? false : allowDuplicate, createRetailer: confirmed, confirmRetailerAlias: confirmed, couponCents, totalCents, lines: prepared, newProducts, ...(invoice ? {invoice,description:'REWE Lieferservice'} : {}) }, data);
      await onSubmit(request);
    } catch (failure) {
      setError(receiptValidationMessage(failure, t, t('spending.validation.failed')));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return <><form className={'form-card card' + (initialDraft ? ' receipt-review-form' : '')} onSubmit={submit}>
    <h2>{t(initialDraft ? 'receipts.review.heading' : 'spending.form.heading')}</h2>
    {compactReceipt && <>
      <p className="muted">{t('receipts.prepare.reviewInstructions')}</p>
      <section className="receipt-review-overview" aria-label={t('receipts.prepare.reviewOverview')}>
        <p role="status">{t('receipts.prepare.reviewProgress',{ready:formats.formatNumber(lines.length-unresolvedCount),remaining:formats.formatNumber(unresolvedCount)})}</p>
        <p role="status" data-reconciled={lines.length>0 && balance?.remaining===0 && unresolvedDiscounts===0}>{balance ? t('receipts.prepare.balance',{net:formats.formatEur(balance.net/100),remaining:formats.formatEur(balance.remaining/100)}) : t('receipts.prepare.balanceUnknown')}</p>
        {lines.length>0 && balance?.remaining===0 && unresolvedDiscounts===0 && <small>{t('receipts.review.reconciled')}</small>}
        {unresolvedDiscounts>0 && <p role="status">{t('receipts.prepare.discountPending',{count:formats.formatNumber(unresolvedDiscounts)})}</p>}
      </section>
    </>}

    <fieldset disabled={busy}>
      <label>{t('spending.field.date')}<input required type="date" value={date} onChange={event => setDate(event.target.value)}/></label>
      <label>{t('spending.field.shop')}<input required={compactReceipt} value={store} onChange={event => { setStore(event.target.value); setConfirmed(false); setSelectedRetailerId(''); }}/></label>
      <label>{t('spending.field.matchRetailer')}<select value={selectedRetailerId} onChange={event => { setSelectedRetailerId(event.target.value); setConfirmed(false); }}><option value="">{t('spending.form.automaticRetailer')}</option>{alphabetical(data.retailers, formats.locale).map(retailer => <option key={retailer.id} value={retailer.id}>{retailer.name}</option>)}</select></label>
      <label><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)}/> {t('spending.form.confirmRetailer')}</label>
      {initialDraft && <label>{t('spending.field.expectedTotal')}<input readOnly={Boolean(invoice)} required inputMode="decimal" value={expectedTotal} onChange={event => setExpectedTotal(event.target.value)}/></label>}
      {invoice && <p className="notice">{t('receipts.invoice.paymentSplit',{bonus:formats.formatEur(invoice.bonusCents/100),card:formats.formatEur(invoice.cardCents/100)})}</p>}
      {lines.map((line, index) => {
        if(invoice && line.invoiceAdjustment) return <fieldset key={line.id} className="receipt-review-line" data-receipt-ready={!reviewIssues[index]?.length}>
          <legend>{t('receipts.prepare.lineNumber',{count:formats.formatNumber(index+1)})}</legend>
          <div className="receipt-line-summary"><strong>{line.description}</strong><span>{formats.formatEur(Number(line.amount))}</span></div>
          <small>{t('receipts.invoice.adjustment')}</small>
        </fieldset>;
        const issues = reviewIssues[index] ?? [];
        let displayAmount=t('receipts.review.notDetected');
        try{displayAmount=formats.formatEur(lineCents(line)/100);}catch{/* Invalid amounts are unresolved, not a quoted price. */}
        const needsReview = issues.length > 0;
        const destinationControl = (
        <label>{t('spending.field.destination')}<select required value={line.destination} onChange={event => {
          assign(line, event.target.value, event.target);
        }}><option value="">{t('spending.form.select')}</option><option value="expense">{t('spending.form.expenseOnly')}</option><option value="existing">{t('spending.form.existingProduct')}</option><option value="new">{t('spending.form.newProduct')}</option></select></label>
        );
        const packageSuggestion = compactReceipt && line.destination === 'new' ? receiptPackageSuggestion(line.description) : {};
        let priceRate = null;
        try {
          const netCents = cents(line.amount, t) - discounts.filter(discount => discountTargets.get(discount.id) === `line:${line.id}`).reduce((sum, discount) => sum + cents(discount.amount, t), 0);
          priceRate = comparablePackagePrice(netCents, line.packSize, line.packUnit, Number(line.packageCount));
        } catch { /* Do not show a price while the amount is incomplete. */ }
        const lineFields = <>
        <label>{t('spending.field.description')}<input required value={line.description} onChange={event => change(line.id, { description: event.target.value, allowNewVariant: false })}/></label>
        <label>{t('spending.field.amount')}<input required inputMode="decimal" value={line.amount} onChange={event => change(line.id, { amount: event.target.value })}/></label>
        {line.destination === 'existing' && <label>{t('spending.field.product')}<select required value={line.productId} onChange={event => {
          const product = data.products.find(record => record.id === event.target.value);
          change(line.id, product && compactReceipt ? { ...receiptProductAssignment(line, product, data), suggestedProductId: null } : { productId: event.target.value, locationId: product?.defaultLocationId ?? '', ...existingPackageMetadata(line, product), suggestedProductId: null });
        }}><option value="">{t('spending.form.select')}</option>{alphabetical(data.products, formats.locale).map(product => <option key={product.id} value={product.id}>{product.name}</option>)}</select></label>}
        {line.destination === 'new' && compactReceipt && candidates(line).length > 0 &&
          <div className="notice"><p>{t('spending.quick.possibleDuplicate')}</p>
            {alphabetical(candidates(line), formats.locale).map(product => <Button key={product.id} type="button" variant="outline" onClick={() => linkExisting(line, product)}>{t('spending.quick.useExisting', { name: product.name })}</Button>)}
            <label><input type="checkbox" required checked={Boolean(line.allowNewVariant)} onChange={event => change(line.id, { allowNewVariant: event.target.checked })}/>{t('spending.quick.confirmVariant')}</label>
          </div>}
        {['new','existing'].includes(line.destination) && <>
          <label>{t('spending.field.location')}<select required value={line.locationId} onChange={event => change(line.id, { locationId: event.target.value })}><option value="">{t('spending.form.select')}</option>{locationGroups.map(group => <optgroup key={group.id} label={group.label}>
            {group.options.map(location => <option key={location.id} value={location.id}>{location.displayName ?? location.name}</option>)}
          </optgroup>)}</select></label>
          <label>{t('spending.field.quantity')}<input required type="number" min="1" step="1" value={line.packageCount} onChange={event => change(line.id, { packageCount: event.target.value })}/></label>
          {compactReceipt && !line.packageCount && !line.suggestedProductId && <Button type="button" variant="outline" onClick={() => change(line.id, { packageCount: '1' })}>{t('spending.quick.onePackage')}</Button>}
          {packageSuggestion.packSize && String(line.packSize) === packageSuggestion.packSize && line.packUnit === packageSuggestion.packUnit && <small className="muted">{t('spending.quick.sizeHint')}</small>}
          <label>{t('spending.field.packSize')}<input required type="number" min="0.001" step="any" value={line.packSize} onChange={event => change(line.id, { packSize: event.target.value, packMetadataSource: 'manual' })}/></label>
          <label>{t('spending.field.packUnit')}<select required value={line.packUnit} onChange={event => change(line.id, { packUnit: event.target.value, packMetadataSource: 'manual' })}><option value="">{t('spending.form.select')}</option><option value="g">g</option><option value="kg">kg</option><option value="ml">ml</option><option value="l">l</option><option value="pieces">{t('spending.form.pieces')}</option></select></label>
          {compactReceipt && line.destination === 'new' && <Button type="button" variant="outline" onClick={() => { ++barcodeRequest.current; setScanLineId(line.id); }}>{t('spending.quick.scanPackage')}</Button>}
          {barcodeStatus?.id === line.id && <small role="status">{t('spending.quick.' + barcodeStatus.key)}</small>}
          {line.receiptMeasured && <small className="muted">{t('receipts.prepare.measuredHint', { amount: formats.formatNumber(Number(line.receiptMeasured.size)), unit: line.receiptMeasured.unit })}</small>}
          {priceRate && <p className="muted">{t('spending.quick.rateHint', { rate: t('priceAnalysis.rate', { amount: formats.formatEur(priceRate.unitCents / 100), unit: t('priceAnalysis.' + priceRate.unit) }) })}</p>}
          {compactReceipt && <Button type="button" variant="ghost" aria-expanded={advancedLines.has(line.id)} onClick={() => setAdvancedLines(previous => {
            const next = new Set(previous);
            if (next.has(line.id)) next.delete(line.id); else next.add(line.id);
            return next;
          })}>{t('spending.quick.optional')}</Button>}
          {(!compactReceipt || advancedLines.has(line.id)) && <>
          {line.destination === 'new' && <><label>EAN<input value={line.ean} onChange={event => change(line.id, { ean: event.target.value, allowNewVariant: false })}/></label><label>{t('spending.field.packageKind')}<select value={line.stockUnit} onChange={event => change(line.id, { stockUnit: event.target.value })}>{Object.entries(packageLabels).map(([unit, key]) => <option key={unit} value={unit}>{t(key)}</option>)}</select></label></>}
          <label>{t('spending.field.onOffer')}<select value={line.onOffer} onChange={event => change(line.id, { onOffer: event.target.value })}><option value="">{t('spending.form.unknown')}</option><option value="yes">{t('spending.form.yes')}</option><option value="no">{t('spending.form.no')}</option></select></label>
          </>}
        </>}
        <Button type="button" disabled={lines.length === 1} onClick={() => setLines(previous => previous.filter(item => item.id !== line.id))}>{t('spending.form.removeLine')}</Button>
        </>;
        return <fieldset key={line.id} className={initialDraft ? 'receipt-review-line' : undefined}
          data-receipt-ready={compactReceipt ? !needsReview : undefined}
          onInvalidCapture={event => {
            const details = event.target.closest('details');
            if (details) details.open = true;
          }}>
          {initialDraft && <legend>{t('receipts.prepare.lineNumber', { count: formats.formatNumber(index + 1) })}</legend>}
          {compactReceipt ? <>
            <div className="receipt-line-summary"><strong>{line.description || t('spending.form.unnamed')}</strong>
              <span>{displayAmount}</span>
            </div>
            {line.receiptKind === 'deposit' && <small>{t('receipts.prepare.depositLine')}</small>}
            {line.receiptQuantity && line.destination !== 'expense' && <small>{t('receipts.prepare.quantityHint', { count: line.receiptQuantity })}</small>}
            {needsReview && <small className="receipt-line-issues">{issues.map(issue=>t('receipts.prepare.issue.'+issue)).join(' · ')}</small>}
            {line.destination === 'existing' && <div className={needsReview ? 'notice' : 'receipt-recognized-summary'}>
              <small>{t(line.suggestedProductId ? 'spending.quick.recognized' : 'receipts.prepare.assignedProduct', { name: data.products.find(product => product.id === line.productId)?.name ?? line.description })}</small>
              {line.locationId && <small> · {locations.find(location => location.id === line.locationId)?.displayName ?? locations.find(location => location.id === line.locationId)?.name ?? ''}</small>}
              {line.packSize && line.packUnit && <small> · {line.packageCount ? line.packageCount + ' × ' : ''}{line.packSize} {line.packUnit}</small>}
              {!isCurrentReceiptSuggestion(line, store, data) && <Button type="button" variant="outline" onClick={() => change(line.id, { suggestedProductId: null })}>{t('spending.quick.confirmChangedMatch')}</Button>}
              {line.suggestedProductId && !line.packageCount && <Button type="button" variant="outline" onClick={() => change(line.id, { packageCount: '1' })}>{t('spending.quick.onePackage')}</Button>}
            </div>}
            {line.destination === '' && alphabetical(candidates(line), formats.locale).map(product => <Button key={product.id} type="button" variant="outline" onClick={() => linkExisting(line, product)}>{t('spending.quick.useExisting', { name: product.name })}</Button>)}
            {line.destination === '' && <Button type="button" variant="outline" onClick={event => assign(line, 'new', event.currentTarget)}>{t('spending.form.newProduct')}</Button>}
            {!needsReview && line.destination!=='existing' && <small>{t(line.destination==='expense'?'spending.form.expenseOnly':'spending.form.newProduct')}</small>}
            <ReceiptLineDetails issues={issues} summary={t('receipts.prepare.editLine')}>
              {destinationControl}
              {lineFields}
            </ReceiptLineDetails>
          </> : <>{destinationControl}{lineFields}</>}
        </fieldset>;
      })}
      <Button type="button" onClick={() => setLines(previous => [...previous, newLine()])}>{t('spending.form.addLine')}</Button>
      {discounts.length > 0 && <fieldset>
        <legend>{t('spending.form.discounts')}</legend>
        <p>{t('spending.form.discountsHint')}</p>
        {discounts.map((discount, index) => {
          const value = discountTargets.get(discount.id) ?? '';
          const targetExists = value === 'coupon' || lines.some(line => value === `line:${line.id}`);
          return <label key={discount.id}>
            {t('spending.form.discountLabel', { index: formats.formatNumber(index + 1, { useGrouping: false }), description: discount.description || t('spending.form.unnamed'), amount: discount.amount })}
            <select required value={targetExists ? value : ''} onChange={event => {
              const target = event.target.value;
              setDiscountTargets(previous => new Map(previous).set(discount.id, target));
            }}>
              <option value="">{t('spending.form.select')}</option>
              <option value="coupon">{t('spending.form.couponOption')}</option>
              {lines.map((line, position) => !line.invoiceAdjustment && <option key={line.id} value={`line:${line.id}`}>
                {t('spending.form.lineLabel', { index: formats.formatNumber(position + 1, { useGrouping: false }), description: line.description || t('spending.form.unnamed') })}
              </option>)}
            </select>
          </label>;
        })}
      </fieldset>}
      <label>{t('spending.field.coupon')}<input required inputMode="decimal" value={coupon} onChange={event => setCoupon(event.target.value)}/></label>
      {!invoice && <label><input type="checkbox" checked={allowDuplicate} onChange={event => setAllowDuplicate(event.target.checked)}/> {t('spending.form.allowDuplicate')}</label>}
    </fieldset>
    {balance && !compactReceipt && <p className="notice" role="status">{t('receipts.prepare.balance', { net: formats.formatEur(balance.net / 100), remaining: formats.formatEur(balance.remaining / 100) })}</p>}
    {error && <p role="alert">{error}</p>}
    <div className={initialDraft ? 'receipt-review-actions' : undefined}>
      <Button type="button" variant={initialDraft ? 'secondary' : 'primary'} disabled={busy} onClick={onCancel}>{t('common.actions.cancel')}</Button>
      <Button type="submit" disabled={busy}>{t('spending.form.save')}</Button>
    </div>
  </form>{scanLineId && <BarcodeScanner onDetect={useBarcode} onClose={() => setScanLineId(null)}/>}</>;
}
