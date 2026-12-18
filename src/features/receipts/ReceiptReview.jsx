import { useState } from 'react';
import { LocationSelect } from '../../components/ui/LocationSelect.jsx';
import { legacyLocationId } from '../../domain/legacyLocationSelection.js';
import { createReceiptReview, hasUnconfirmedQuantityConflicts, reviewAmount, reviewTotals } from '../../domain/receipts/receiptReview.js';
import { parseReceiptOcr } from '../../domain/receipts/receiptOcrSelection.js';
import { supportedReceiptParsers } from '../../domain/receipts/parsers/registry.js';
import { createReviewedReceiptDraft, prepareReviewedReceiptPurchase } from '../../domain/receipts/reviewedReceiptPurchase.js';
import { ReviewedReceiptLine } from './ReviewedReceiptLine.jsx';
import { prepareReceiptPurchase } from '../../domain/receipts/receiptPurchase.js';

const alternativeLabel = alternative => alternative.mode === 'fast' ? 'Schneller Entwurf' : alternative.mode === 'regions' ? 'Regionen' : `PSM ${alternative.mode}`;
const displayAmount = cents => Number.isSafeInteger(cents) ? `${(cents / 100).toFixed(2).replace('.', ',')} €` : 'nicht erkannt';

export function ReceiptReview({ receipt: initialReceipt, ocrResult, ocrAlternatives = [], catalog, locations, purchaseData, onConfirm, canConfirm = true, locked = false, canReparse = true }) {
  const [receipt, setReceipt] = useState(initialReceipt);
  const [retailerOverride, setRetailerOverride] = useState('');
  const [selectedAlternative, setSelectedAlternative] = useState(null);
  const activeOcrResult = selectedAlternative?.result ?? ocrResult;
  const createDraft = source => purchaseData ? createReviewedReceiptDraft(source, purchaseData) : createReceiptReview(source, catalog, locations);
  const [review, setReview] = useState(() => createDraft(receipt));
  const [nextId, setNextId] = useState(receipt.items.length);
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

  function replaceDraft(result) {
    if (!result || locked || !canReparse) return false;
    const initialReview = createDraft(receipt);
    if (JSON.stringify(review) !== JSON.stringify(initialReview) &&
        !window.confirm('Die erneute Auswertung ersetzt deine Änderungen. Möchtest du fortfahren?')) return false;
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
      setValidationError(error.reason ? 'Bitte Zuordnung, Lagerort, Packungsgröße und Menge prüfen. Die Einkaufsliste könnte sich geändert haben.' : error.message);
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
    <section aria-label="Kassenbon prüfen">
      <h3>Kassenbon prüfen</h3>
      <p>Falls du diesen Einkauf bereits manuell erfasst hast, brich den Import ab, damit der Bestand nicht doppelt gebucht wird.</p>
      <fieldset disabled={locked} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      {activeOcrResult && (
        <div className="form-grid">
          <label>Kassenbon-Format<select value={retailerOverride} disabled={!canReparse} onChange={event => setRetailerOverride(event.target.value)}>
            <option value="">Automatisch</option>
            {supportedReceiptParsers.map(retailer => <option key={retailer} value={retailer}>{retailer}</option>)}
          </select></label>
          <button type="button" className="secondary" disabled={locked || !canReparse} onClick={reparse}>Text neu auswerten</button>
        </div>
      )}
      {ocrAlternatives.length > 0 && (
        <section aria-label="Alternative OCR-Entwürfe">
          <h4>Alternative OCR-Entwürfe</h4>
          <p>Aktiver Entwurf: {selectedAlternative ? alternativeLabel(selectedAlternative) : 'Schneller Entwurf'}. Die OCR-Diagnose oben gehört zur ersten Erkennung.</p>
          <p>Vergleiche die erkannten Angaben mit dem Original. Die Übernahme ersetzt den gesamten Entwurf, nicht nur einzelne Felder.</p>
          {ocrAlternatives.map(alternative => {
            const label = alternativeLabel(alternative);
            const preview = parseReceiptOcr(alternative.result, { retailerOverride: retailerOverride || null });
            return (
              <details key={alternative.mode}>
                <summary>{label} · {preview.items.length} Positionen · {displayAmount(preview.totalCents)}</summary>
                <p>Supermarkt: {preview.retailer ?? 'nicht erkannt'} · Datum: {preview.date ?? 'nicht erkannt'}</p>
                <p>OCR-Konfidenz: {Number.isFinite(alternative.result.confidence) ? `${alternative.result.confidence} %` : '–'} · {alternative.source === 'enhanced' ? 'Bild verbessert' : 'Unverbessertes Bild'}</p>
                {alternative.mode === 'regions' && <p>Experimentelle Regionenerkennung. Konfidenz ist ein gewichteter Mittelwert; bitte auf fehlende oder doppelte Zeilen prüfen.</p>}
                <p>{preview.reconciled ? 'Rechnerisch stimmig – bitte prüfen.' : 'Nicht abgeglichen – bitte prüfen.'}</p>
                <ul>
                  {preview.items.map((item, index) => <li key={index}>{item.description} · {item.quantity ?? '–'} · {displayAmount(item.amountCents)}{item.quantityConflict ? ' · Menge prüfen' : ''}</li>)}
                </ul>
                <details>
                  <summary>Erkannter Text ({label})</summary>
                  <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{alternative.result.text}</pre>
                </details>
                <button type="button" className="secondary" disabled={locked || !canReparse} onClick={() => selectAlternative(alternative)}>{label} übernehmen</button>
              </details>
            );
          })}
        </section>
      )}
      <div className="form-grid">
        <label>Supermarkt<input value={review.retailer} onChange={event => updateField('retailer', event.target.value)}/></label>
        <label>Datum<input type="date" value={review.date} onChange={event => updateField('date', event.target.value)}/></label>
        <label>Kassenbonsumme (€)<input inputMode="decimal" value={review.total} onChange={event => updateField('total', event.target.value)}/></label>
      </div>
      {showTaxSuggestion && (
        <div className="notice">
          <p>Vorgeschlagene Kassenbonsumme: {suggestedTotal} € (aus erkannten Steuerzeilen). Bitte mit dem Original vergleichen; Steuerzeilen können fehlen.</p>
          <button type="button" className="secondary" disabled={locked} onClick={() => updateField('total', suggestedTotal)}>MwSt.-Vorschlag übernehmen</button>
        </div>
      )}
      {showNumericSuggestion && (
        <div className="notice">
          <p>Vorgeschlagene Kassenbonsumme: {numericTotal} € (aus erneuter Zahlenerkennung). Bitte mit dem Original vergleichen.</p>
          <button type="button" className="secondary" disabled={locked} onClick={() => updateField('total', numericTotal)}>OCR-Vorschlag übernehmen</button>
        </div>
      )}
      {showPaymentSuggestion && (
        <div className="notice">
          <p>Vorgeschlagene Kassenbonsumme: {paymentTotal} € (aus erkanntem Zahlungsbetrag). Bitte mit dem Original vergleichen.</p>
          <button type="button" className="secondary" disabled={locked} onClick={() => updateField('total', paymentTotal)}>Zahlungsbetrag übernehmen</button>
        </div>
      )}
      {review.items.map((item, index) => (
        <fieldset className="card" key={item.id}>
          <legend>Position {index + 1}</legend>
          <div className="form-grid">
            <label>Bezeichnung<input value={item.description} onChange={event => updateItem(item.id, { description: event.target.value })}/></label>
            <label>Art<select value={item.kind} onChange={event => updateItem(item.id, {
              kind: event.target.value, destination: event.target.value === 'product' ? '' : 'expense', productId: '', locationId: '', ...(purchaseData ? { shopping: null, target: null, packages: '' } : {})
            })}>
              <option value="product">Produkt</option>
              <option value="deposit">Pfand</option>
              <option value="discount">Rabatt</option>
              <option value="return">Rückgabe</option>
              <option value="other">Sonstiges</option>
            </select></label>
            <label>Betrag (€)<input inputMode="decimal" value={item.amount} onChange={event => updateItem(item.id, { amount: event.target.value })}/></label>
            {item.kind === 'product' && purchaseData && <ReviewedReceiptLine item={item} items={review.items} data={purchaseData} onChange={changes => updateItem(item.id, changes)}/>}
            {item.kind === 'product' && !purchaseData && (
              <>
                <label>Zuordnung<select value={item.destination === 'existing' ? item.productId : item.destination} onChange={event => selectProduct(item, event.target.value)}>
                  <option value="">Bitte auswählen</option>
                  <option value="new">Neues Produkt</option>
                  <option value="expense">Nur Ausgabe erfassen</option>
                  {catalog.map(product => <option key={product.id} value={product.id}>{product.name}</option>)}
                </select></label>
                {item.destination !== 'expense' && (
                  <>
                    <label>Menge<input inputMode="decimal" value={item.quantity} onChange={event => updateItem(item.id, { quantity: event.target.value })}/></label>
                    <label>Einheit<input value={item.unit} onChange={event => updateItem(item.id, { unit: event.target.value })}/></label>
                    <label>Lagerort<LocationSelect locations={locations} value={item.locationId} onChange={event => updateItem(item.id, { locationId: event.target.value })}/></label>
                  </>
                )}
              </>
            )}
          </div>
          {item.quantityConflict && (
            <div className="notice">
              <p>OCR-Mengenabweichung: {item.quantityConflict.quantity} × {(item.quantityConflict.unitPriceCents / 100).toFixed(2).replace('.', ',')} €;
                Positionsbetrag: {(item.quantityConflict.amountCents / 100).toFixed(2).replace('.', ',')} €.</p>
              {Number.isSafeInteger(item.quantityConflict.amountCents / item.quantityConflict.quantity) && (
                <p>Rechnerischer Einzelpreis: {(item.quantityConflict.amountCents / item.quantityConflict.quantity / 100).toFixed(2).replace('.', ',')} € (nicht bestätigt).</p>
              )}
              <p>Bitte Menge und Positionsbetrag mit dem Original vergleichen und gegebenenfalls korrigieren.</p>
              <label><input type="checkbox" checked={item.quantityConfirmed === true}
                onChange={event => updateItem(item.id, { quantityConfirmed: event.target.checked })}/> Position mit Original verglichen</label>
            </div>
          )}
          <button type="button" className="secondary" onClick={() => setReview(previous => ({
            ...previous, items: previous.items.filter(entry => entry.id !== item.id)
          }))}>Position entfernen</button>
        </fieldset>
      ))}
      <button type="button" className="secondary" onClick={addLine}>Position hinzufügen</button>
      {totals.reconciled
        ? <p role="status">Kassenbonsumme stimmt überein.</p>
        : <p className="notice" role="alert">{totals.differenceCents === null
          ? 'Bitte Beträge und Kassenbonsumme prüfen.'
          : `Abweichung: ${(totals.differenceCents / 100).toFixed(2).replace('.', ',')} €`}</p>}
      {pendingQuantityConflicts && <p className="notice" role="alert">Bitte Positionen mit Mengenabweichungen prüfen.</p>}
      <p>Bitte alle erkannten und fehlenden Angaben prüfen.</p>
      {receipt.spatialText && <p className="notice">Textzeilen wurden anhand ihrer Position neu zugeordnet. Bitte Produktnamen und Preise mit dem Foto vergleichen.</p>}
      {receipt.spatialText && <details>
        <summary>Räumlich zugeordneter Text</summary>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{receipt.spatialText}</pre>
      </details>}
      <details>
        <summary>Erkannter Text</summary>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{receipt.rawText}</pre>
      </details>
      {validationError && <p className="notice" role="alert">{validationError}</p>}
      {onConfirm && <button type="button" className="primary" disabled={!canConfirm || !totals.reconciled || pendingQuantityConflicts} onClick={confirmPurchase}>Einkauf bestätigen</button>}
      </fieldset>
    </section>
  );
}
