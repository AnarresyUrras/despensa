import { alphabetical, alphabeticalLabels } from '../../utils/alphabetical.js';
import { useAppLocale } from '../../i18n/appLocale.js';
import { receiptValidationMessage } from './receiptValidationMessage.js';
import { useLayoutEffect, useState } from 'react';
import { LocationSelect } from '../../components/ui/LocationSelect.jsx';
import { legacyLocationId } from '../../domain/legacyLocationSelection.js';
import { createReceiptReview, hasUnconfirmedQuantityConflicts, reviewAmount, reviewTotals } from '../../domain/receipts/receiptReview.js';
import { parseReceiptOcr } from '../../domain/receipts/receiptOcrSelection.js';
import { supportedReceiptParsers } from '../../domain/receipts/parsers/registry.js';
import { createReviewedReceiptDraft, prepareReviewedReceiptPurchase } from '../../domain/receipts/reviewedReceiptPurchase.js';
import { ReviewedReceiptLine } from './ReviewedReceiptLine.jsx';
import { prepareReceiptPurchase } from '../../domain/receipts/receiptPurchase.js';

export function ReceiptReview({ receipt: initialReceipt, ocrResult, ocrAlternatives = [], resumeDraft, onDraftChange, catalog, locations, purchaseData, onConfirm, canConfirm = true, locked = false, canReparse = true, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  const alternativeLabel = alternative => alternative.mode === 'fast' ? t('receipts.draft.fast') :
    alternative.mode === 'regions' ? t('receipts.draft.regions') : t('receipts.draft.psm', { mode: alternative.mode });
  const displayAmount = cents => {
    if (!Number.isSafeInteger(cents)) return t('receipts.review.notDetected');
    const amount = formats.formatEur(cents / 100);
    return formats.locale.split('-')[0] === 'de' ? amount.replace('\u00a0', ' ') : amount;
  };
  const [receipt, setReceipt] = useState(resumeDraft?.receipt ?? initialReceipt);
  const [retailerOverride, setRetailerOverride] = useState(resumeDraft?.retailerOverride ?? '');
  const [selectedAlternative, setSelectedAlternative] = useState(resumeDraft?.selectedAlternative ?? null);
  const activeOcrResult = selectedAlternative?.result ?? ocrResult;
  const createDraft = source => purchaseData ? createReviewedReceiptDraft(source, purchaseData) : createReceiptReview(source, catalog, locations);
  const [review, setReview] = useState(() => resumeDraft?.review ?? createDraft(receipt));
  const [nextId, setNextId] = useState(resumeDraft?.nextId ?? receipt.items.length);
  const totals = reviewTotals(review);
  const pendingQuantityConflicts = hasUnconfirmedQuantityConflicts(review);
  const taxSuggestion = receipt.taxTotalSuggestionCents;
  const showTaxSuggestion = Number.isSafeInteger(taxSuggestion) && taxSuggestion > 0 &&
    taxSuggestion !== reviewAmount(review.total);
  const suggestedTotal = showTaxSuggestion ? (taxSuggestion / 100).toFixed(2).replace('.', ',') : '';
  const numericSuggestion = receipt.numericTotalSuggestionCents;
  const showNumericSuggestion = Number.isSafeInteger(numericSuggestion) && numericSuggestion > 0 &&
    numericSuggestion !== reviewAmount(review.total);
  const numericTotal = showNumericSuggestion ? (numericSuggestion / 100).toFixed(2).replace('.', ',') : '';
  const paymentSuggestion = receipt.paymentTotalSuggestionCents;
  const showPaymentSuggestion = Number.isSafeInteger(paymentSuggestion) && paymentSuggestion > 0 &&
    paymentSuggestion !== reviewAmount(review.total);
  const paymentTotal = showPaymentSuggestion ? (paymentSuggestion / 100).toFixed(2).replace('.', ',') : '';
  const [validationError, setValidationError] = useState('');

  // Propagate edits before paint so a phone lock cannot skip a passive effect.
  useLayoutEffect(() => {
    onDraftChange?.({ receipt, retailerOverride, selectedAlternative, review, nextId });
  }, [onDraftChange, receipt, retailerOverride, selectedAlternative, review, nextId]);

  function replaceDraft(result) {
    if (!result || locked || !canReparse) return false;
    const initialReview = createDraft(receipt);
    if (JSON.stringify(review) !== JSON.stringify(initialReview) &&
        !window.confirm(t('receipts.review.confirmReplace'))) return false;
    const next = parseReceiptOcr(result, { retailerOverride: retailerOverride || null });
    setReceipt(next);
    setReview(createDraft(next));
    setNextId(next.items.length);
    setValidationError('');
    return true;
  }

  function reparse() {
    replaceDraft(activeOcrResult);
  }

  function selectAlternative(alternative) {
    if (replaceDraft(alternative.result)) setSelectedAlternative(alternative);
  }

  function confirmPurchase() {
    let payload;
    try {
      payload = purchaseData ? prepareReviewedReceiptPurchase(review, purchaseData) : prepareReceiptPurchase(review, catalog, locations);
    } catch (error) {
      setValidationError(error.reason ? t('receipts.review.invalid') : receiptValidationMessage(error, t));
      return;
    }
    setValidationError('');
    onConfirm(payload);
  }

  function updateField(key, value) {
    setReview(previous => ({ ...previous, [key]: value }));
  }

  function updateItem(id, changes) {
    setReview(previous => ({
      ...previous,
      items: previous.items.map(item => item.id === id ? {
        ...item,
        ...(item.quantityConflict && ['description', 'kind', 'amount', 'quantity', 'unit', 'destination', 'productId', 'shopping', 'target', 'packages']
          .some(key => Object.hasOwn(changes, key) && changes[key] !== item[key]) ? { quantityConfirmed: false } : {}),
        ...changes
      } : item)
    }));
  }

  function selectProduct(item, value) {
    const product = catalog.find(entry => entry.id === value);
    if (product) {
      updateItem(item.id, { destination: 'existing', productId: product.id, locationId: legacyLocationId(locations, product.defaultLocation) });
    } else {
      updateItem(item.id, { destination: value, productId: '', locationId: '' });
    }
  }

  function addLine() {
    setReview(previous => ({ ...previous, items: [...previous.items, {
      id: nextId, description: '', kind: 'product', amount: '', quantity: '', unit: '',
      destination: '', productId: '', locationId: '', ...(purchaseData ? { shopping: null, packages: '' } : {})
    }] }));
    setNextId(value => value + 1);
  }

  return (
    <section aria-label={t('receipts.review.heading')}>
      <h3>{t('receipts.review.heading')}</h3>
      <p>{t('receipts.review.avoidDuplicate')}</p>
      <fieldset disabled={locked} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      {activeOcrResult && (
        <div className="form-grid">
          <label>{t('receipts.review.format')}<select value={retailerOverride} disabled={!canReparse} onChange={event => setRetailerOverride(event.target.value)}>
            <option value="">{t('receipts.review.automatic')}</option>
            {alphabeticalLabels(supportedReceiptParsers, formats.locale).map(retailer => <option key={retailer} value={retailer}>{retailer}</option>)}
          </select></label>
          <button type="button" className="secondary" disabled={locked || !canReparse} onClick={reparse}>{t('receipts.review.reparse')}</button>
        </div>
      )}
      {ocrAlternatives.length > 0 && (
        <section aria-label={t('receipts.draft.heading')}>
          <h4>{t('receipts.draft.heading')}</h4>
          <p>{t('receipts.draft.active', { name: selectedAlternative ? alternativeLabel(selectedAlternative) : t('receipts.draft.fast') })}</p>
          <p>{t('receipts.draft.warning')}</p>
          {ocrAlternatives.map(alternative => {
            const label = alternativeLabel(alternative);
            const preview = parseReceiptOcr(alternative.result, { retailerOverride: retailerOverride || null });
            return (
              <details key={alternative.mode}>
                <summary>{t('receipts.draft.summary', { name: label, count: formats.formatNumber(preview.items.length, { useGrouping: false }), total: displayAmount(preview.totalCents) })}</summary>
                <p>{t('receipts.draft.metadata', { shop: preview.retailer ?? t('receipts.review.notDetected'), date: preview.date ?? t('receipts.review.notDetected') })}</p>
                <p>{t('receipts.draft.confidence', { confidence: Number.isFinite(alternative.result.confidence) ? t('receipts.draft.confidencePercent', { amount: formats.formatNumber(alternative.result.confidence, { maximumSignificantDigits: 17 }) }) : '–', source: alternative.source === 'enhanced' ? t('receipts.draft.enhanced') : t('receipts.draft.original') })}</p>
                {alternative.mode === 'regions' && <p>{t('receipts.draft.experimental')}</p>}
                <p>{preview.reconciled ? t('receipts.draft.reconciled') : t('receipts.draft.unreconciled')}</p>
                <ul>
                  {preview.items.map((item, index) => <li key={index}>{t('receipts.draft.line', { name: item.description, qty: item.quantity ?? '–', amount: displayAmount(item.amountCents) })}{item.quantityConflict ? t('receipts.draft.checkQuantity') : ''}</li>)}
                </ul>
                <details>
                  <summary>{t('receipts.draft.rawText', { name: label })}</summary>
                  <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{alternative.result.text}</pre>
                </details>
                <button type="button" className="secondary" disabled={locked || !canReparse} onClick={() => selectAlternative(alternative)}>{t('receipts.draft.use', { name: label })}</button>
              </details>
            );
          })}
        </section>
      )}
      <div className="form-grid">
        <label>{t('receipts.field.retailer')}<input value={review.retailer} onChange={event => updateField('retailer', event.target.value)}/></label>
        <label>{t('receipts.field.date')}<input type="date" value={review.date} onChange={event => updateField('date', event.target.value)}/></label>
        <label>{t('receipts.field.total')}<input inputMode="decimal" value={review.total} onChange={event => updateField('total', event.target.value)}/></label>
      </div>
      {showTaxSuggestion && (
        <div className="notice">
          <p>{t('receipts.suggestion.tax', { total: displayAmount(taxSuggestion) })}</p>
          <button type="button" className="secondary" disabled={locked} onClick={() => updateField('total', suggestedTotal)}>{t('receipts.review.useTaxTotal')}</button>
        </div>
      )}
      {showNumericSuggestion && (
        <div className="notice">
          <p>{t('receipts.suggestion.numeric', { total: displayAmount(numericSuggestion) })}</p>
          <button type="button" className="secondary" disabled={locked} onClick={() => updateField('total', numericTotal)}>{t('receipts.review.useOcrTotal')}</button>
        </div>
      )}
      {showPaymentSuggestion && (
        <div className="notice">
          <p>{t('receipts.suggestion.payment', { total: displayAmount(paymentSuggestion) })}</p>
          <button type="button" className="secondary" disabled={locked} onClick={() => updateField('total', paymentTotal)}>{t('receipts.review.usePaymentTotal')}</button>
        </div>
      )}
      {review.items.map((item, index) => (
        <fieldset className="card" key={item.id}>
          <legend>{t('receipts.line.heading', { index: formats.formatNumber(index + 1, { useGrouping: false }) })}</legend>
          <div className="form-grid">
            <label>{t('receipts.field.description')}<input value={item.description} onChange={event => updateItem(item.id, { description: event.target.value })}/></label>
            <label>{t('receipts.field.kind')}<select value={item.kind} onChange={event => updateItem(item.id, {
              kind: event.target.value, destination: event.target.value === 'product' ? '' : 'expense', productId: '', locationId: '', ...(purchaseData ? { shopping: null, target: null, packages: '' } : {})
            })}>
              <option value="product">{t('receipts.line.product')}</option>
              <option value="deposit">{t('receipts.line.deposit')}</option>
              <option value="discount">{t('receipts.line.discount')}</option>
              <option value="return">{t('receipts.line.return')}</option>
              <option value="other">{t('receipts.line.other')}</option>
            </select></label>
            <label>{t('receipts.field.amount')}<input inputMode="decimal" value={item.amount} onChange={event => updateItem(item.id, { amount: event.target.value })}/></label>
            {item.kind === 'product' && purchaseData && <ReviewedReceiptLine item={item} items={review.items} data={purchaseData} t={t} formats={formats} onChange={changes => updateItem(item.id, changes)}/>}
            {item.kind === 'product' && !purchaseData && (
              <>
                <label>{t('receipts.line.destination')}<select value={item.destination === 'existing' ? item.productId : item.destination} onChange={event => selectProduct(item, event.target.value)}>
                  <option value="">{t('receipts.line.select')}</option>
                  <option value="new">{t('receipts.line.newProduct')}</option>
                  <option value="expense">{t('receipts.line.expenseOnly')}</option>
                  {alphabetical(catalog, formats.locale).map(product => <option key={product.id} value={product.id}>{product.name}</option>)}
                </select></label>
                {item.destination !== 'expense' && (
                  <>
                    <label>{t('receipts.field.quantity')}<input inputMode="decimal" value={item.quantity} onChange={event => updateItem(item.id, { quantity: event.target.value })}/></label>
                    <label>{t('receipts.field.unit')}<input value={item.unit} onChange={event => updateItem(item.id, { unit: event.target.value })}/></label>
                    <label>{t('receipts.field.location')}<LocationSelect t={t} locations={locations} value={item.locationId} onChange={event => updateItem(item.id, { locationId: event.target.value })}/></label>
                  </>
                )}
              </>
            )}
          </div>
          {item.quantityConflict && (
            <div className="notice">
              <p>{t('receipts.conflict.amount', { quantity: item.quantityConflict.quantity, rate: displayAmount(item.quantityConflict.unitPriceCents), amount: displayAmount(item.quantityConflict.amountCents) })}</p>
              {Number.isSafeInteger(item.quantityConflict.amountCents / item.quantityConflict.quantity) && (
                <p>{t('receipts.conflict.expectedRate', { amount: displayAmount(item.quantityConflict.amountCents / item.quantityConflict.quantity) })}</p>
              )}
              <p>{t('receipts.conflict.hint')}</p>
              <label><input type="checkbox" checked={item.quantityConfirmed === true}
                onChange={event => updateItem(item.id, { quantityConfirmed: event.target.checked })}/> {t('receipts.conflict.confirm')}</label>
            </div>
          )}
          <button type="button" className="secondary" onClick={() => setReview(previous => ({
            ...previous, items: previous.items.filter(entry => entry.id !== item.id)
          }))}>{t('receipts.line.remove')}</button>
        </fieldset>
      ))}
      <button type="button" className="secondary" onClick={addLine}>{t('receipts.line.add')}</button>
      {totals.reconciled
        ? <p role="status">{t('receipts.review.reconciled')}</p>
        : <p className="notice" role="alert">{totals.differenceCents === null
          ? t('receipts.review.invalidTotal')
          : t('receipts.review.difference', { amount: displayAmount(totals.differenceCents) })}</p>}
      {pendingQuantityConflicts && <p className="notice" role="alert">{t('receipts.conflict.pending')}</p>}
      <p>{t('receipts.review.checkAll')}</p>
      {receipt.spatialText && <p className="notice">{t('receipts.review.spatialHint')}</p>}
      {receipt.spatialText && <details>
        <summary>{t('receipts.review.spatialText')}</summary>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{receipt.spatialText}</pre>
      </details>}
      <details>
        <summary>{t('receipts.review.rawText')}</summary>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{receipt.rawText}</pre>
      </details>
      {validationError && <p className="notice" role="alert">{validationError}</p>}
      {onConfirm && <button type="button" className="primary" disabled={!canConfirm || !totals.reconciled || pendingQuantityConflicts} onClick={confirmPurchase}>{t('receipts.review.submit')}</button>}
      </fieldset>
    </section>
  );
}
