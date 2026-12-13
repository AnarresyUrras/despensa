import { useState } from 'react';
import { createReceiptReview, reviewTotals } from '../../domain/receipts/receiptReview.js';
import { prepareReceiptPurchase } from '../../domain/receipts/receiptPurchase.js';

export function ReceiptReview({ receipt, catalog, locations, onConfirm, canConfirm = true, locked = false }) {
  const [review, setReview] = useState(() => createReceiptReview(receipt, catalog));
  const [nextId, setNextId] = useState(receipt.items.length);
  const totals = reviewTotals(review);
  const [validationError, setValidationError] = useState('');

  function confirmPurchase() {
    let payload;
    try {
      payload = prepareReceiptPurchase(review, catalog, locations);
    } catch (error) {
      setValidationError(error.message);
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
      items: previous.items.map(item => item.id === id ? { ...item, ...changes } : item)
    }));
  }

  function selectProduct(item, value) {
    const product = catalog.find(entry => entry.id === value);
    if (product) {
      updateItem(item.id, { destination: 'existing', productId: product.id, location: product.defaultLocation ?? '' });
    } else {
      updateItem(item.id, { destination: value, productId: '', location: '' });
    }
  }

  function addLine() {
    setReview(previous => ({ ...previous, items: [...previous.items, {
      id: nextId, description: '', kind: 'product', amount: '', quantity: '', unit: '',
      destination: '', productId: '', location: ''
    }] }));
    setNextId(value => value + 1);
  }

  return (
    <section aria-label="Kassenbon prüfen">
      <h3>Kassenbon prüfen</h3>
      <fieldset disabled={locked} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <div className="form-grid">
        <label>Supermarkt<input value={review.retailer} onChange={event => updateField('retailer', event.target.value)}/></label>
        <label>Datum<input type="date" value={review.date} onChange={event => updateField('date', event.target.value)}/></label>
        <label>Kassenbonsumme (€)<input inputMode="decimal" value={review.total} onChange={event => updateField('total', event.target.value)}/></label>
      </div>
      {review.items.map((item, index) => (
        <fieldset className="card" key={item.id}>
          <legend>Position {index + 1}</legend>
          <div className="form-grid">
            <label>Bezeichnung<input value={item.description} onChange={event => updateItem(item.id, { description: event.target.value })}/></label>
            <label>Art<select value={item.kind} onChange={event => updateItem(item.id, {
              kind: event.target.value, destination: event.target.value === 'product' ? '' : 'expense', productId: '', location: ''
            })}>
              <option value="product">Produkt</option>
              <option value="deposit">Pfand</option>
              <option value="discount">Rabatt</option>
              <option value="return">Rückgabe</option>
              <option value="other">Sonstiges</option>
            </select></label>
            <label>Betrag (€)<input inputMode="decimal" value={item.amount} onChange={event => updateItem(item.id, { amount: event.target.value })}/></label>
            {item.kind === 'product' && (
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
                    <label>Lagerort<select value={item.location} onChange={event => updateItem(item.id, { location: event.target.value })}>
                      <option value="">Bitte auswählen</option>
                      {[...new Set([...locations, ...(item.location ? [item.location] : [])])].map(location => <option key={location}>{location}</option>)}
                    </select></label>
                  </>
                )}
              </>
            )}
          </div>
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
      <p>Bitte alle erkannten und fehlenden Angaben prüfen.</p>
      <details>
        <summary>Erkannter Text</summary>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{receipt.rawText}</pre>
      </details>
      {validationError && <p className="notice" role="alert">{validationError}</p>}
      {onConfirm && <button type="button" className="primary" disabled={!canConfirm || !totals.reconciled} onClick={confirmPurchase}>Einkauf bestätigen</button>}
      </fieldset>
    </section>
  );
}
