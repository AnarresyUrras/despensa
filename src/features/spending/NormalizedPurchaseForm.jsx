import { useRef, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { prepareNormalizedPurchase } from '../../domain/receipts/normalizedPurchaseInput.js';
import { selectNormalizedLocationOptions } from '../../domain/normalizedHousehold.js';
import { isGenericRetailerName, resolveRetailer } from '../../domain/retailerAliases.js';

const newLine = () => ({ id: crypto.randomUUID(), description: '', amount: '', destination: 'expense', productId: '', locationId: '', packageCount: '1', packSize: '', packUnit: '', stockUnit: 'packages', ean: '', onOffer: '' });
function cents(value) {
  const text = String(value).trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw new Error('Ungültiger Betrag');
  const [whole, fraction = ''] = text.split('.');
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(result)) throw new Error('Ungültiger Betrag');
  return result;
}

export function NormalizedPurchaseForm({ data, initialDraft, onSubmit, onCancel }) {
  const [id] = useState(() => initialDraft?.id ?? crypto.randomUUID());
  const [date, setDate] = useState(initialDraft?.date ?? new Date().toLocaleDateString('sv-SE'));
  const [store, setStore] = useState(initialDraft?.store ?? '');
  const [retailerId] = useState(() => `retailer-${crypto.randomUUID()}`);
  const [selectedRetailerId, setSelectedRetailerId] = useState('');
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [coupon, setCoupon] = useState(initialDraft?.coupon ?? '0');
  const [lines, setLines] = useState(() => initialDraft?.lines ?? [newLine()]);
  const discounts = initialDraft?.discounts ?? [];
  const [discountTargets, setDiscountTargets] = useState(() => new Map());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [expectedTotal, setExpectedTotal] = useState(initialDraft?.expectedTotal ?? '');
  const locations = selectNormalizedLocationOptions(data);
  const change = (id, patch) => setLines(previous => previous.map(line => line.id === id ? { ...line, ...patch } : line));
  async function submit(event) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setError('');
    setBusy(true);
    try {
      const newProducts = [];
      const prepared = lines.map(line => {
        if (!['expense', 'existing', 'new'].includes(line.destination)) throw new Error('Bitte jede Position zuordnen.');
        const base = { id: line.id, description: line.description, amountCents: cents(line.amount) };
        if (line.destination === 'expense') return base;
        // The line UUID also gives the new master record a stable identity across retries.
        const productId = line.destination === 'new' ? `product-${line.id}` : line.productId;
        if (line.destination === 'new') newProducts.push({ id: productId, name: line.description.trim(), ean: line.ean.trim(), categoryId: null, stockUnit: line.stockUnit });
        return { ...base, productId, locationId: line.locationId || null, packageCount: Number(line.packageCount), packSize: line.packSize ? Number(line.packSize) : null, packUnit: line.packUnit || null, onOffer: line.onOffer === '' ? null : line.onOffer === 'yes' };
      });
      let couponCents = cents(coupon);
      const positions = new Map(prepared.map(line => [`line:${line.id}`, line]));
      for (const discount of discounts) {
        const target = discountTargets.get(discount.id);
        const amountCents = cents(discount.amount);
        if (target === 'coupon') {
          couponCents += amountCents;
          continue;
        }
        const position = positions.get(target);
        if (!position) throw new Error('Bitte jeden erkannten Rabatt zuordnen.');
        if (amountCents > position.amountCents) throw new Error('Der Rabatt übersteigt den Betrag der Position.');
        // Apply to a fresh copy at submit, never to the editable receipt evidence.
        position.amountCents -= amountCents;
        if (position.productId) position.onOffer = true;
      }
      const totalCents = prepared.reduce((sum, line) => sum + line.amountCents, 0) - couponCents;
      if (initialDraft && cents(expectedTotal) !== totalCents) throw new Error('Die Positionen stimmen nicht mit dem Kassenbon-Gesamtbetrag überein.');
      const known = isGenericRetailerName(store) ? null : resolveRetailer(data.retailers, store);
      const request = prepareNormalizedPurchase({ id, date, store, retailerId: known?.id ?? (selectedRetailerId || retailerId), allowDuplicate, createRetailer: confirmed, confirmRetailerAlias: confirmed, couponCents, totalCents, lines: prepared, newProducts }, data);
      await onSubmit(request);
    } catch (failure) {
      setError(failure.message || 'Einkauf konnte nicht gespeichert werden.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return <form className="form-card card" onSubmit={submit}>
    <h2>Einkauf erfassen</h2>
    <fieldset disabled={busy}>
      <label>Datum<input required type="date" value={date} onChange={event => setDate(event.target.value)}/></label>
      <label>Geschäft<input value={store} onChange={event => { setStore(event.target.value); setConfirmed(false); setSelectedRetailerId(''); }}/></label>
      <label>Geschäft zuordnen<select value={selectedRetailerId} onChange={event => { setSelectedRetailerId(event.target.value); setConfirmed(false); }}><option value="">Automatisch / neues Geschäft</option>{data.retailers.map(retailer => <option key={retailer.id} value={retailer.id}>{retailer.name}</option>)}</select></label>
      <label><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)}/> Neues Geschäft oder abweichenden Namen bestätigen</label>
      {lines.map(line => <fieldset key={line.id}>
        <label>Beschreibung<input required value={line.description} onChange={event => change(line.id, { description: event.target.value })}/></label>
        <label>Betrag (€)<input required inputMode="decimal" value={line.amount} onChange={event => change(line.id, { amount: event.target.value })}/></label>
        <label>Zuordnung<select required value={line.destination} onChange={event => change(line.id, { destination: event.target.value, productId: '', locationId: '' })}><option value="">Auswählen</option><option value="expense">Nur Ausgabe</option><option value="existing">Vorhandenes Produkt</option><option value="new">Neues Produkt</option></select></label>
        {line.destination === 'existing' && <label>Produkt<select required value={line.productId} onChange={event => {
          const product = data.products.find(record => record.id === event.target.value);
          change(line.id, { productId: event.target.value, locationId: product?.defaultLocationId ?? '', packSize: product?.packSize ?? '', packUnit: product?.packUnit ?? '' });
        }}><option value="">Auswählen</option>{data.products.map(product => <option key={product.id} value={product.id}>{product.name}</option>)}</select></label>}
        {line.destination === 'new' && <><label>EAN<input value={line.ean} onChange={event => change(line.id, { ean: event.target.value })}/></label><label>Verpackungsart<select value={line.stockUnit} onChange={event => change(line.id, { stockUnit: event.target.value })}>{['packages','cans','jars','bags','pieces','cartons'].map((unit, index) => <option key={unit} value={unit}>{['Packungen','Dosen','Gläser','Beutel','Stück','Kartons'][index]}</option>)}</select></label></>}
        {line.destination !== 'expense' && <>
          <label>Lagerort<select required value={line.locationId} onChange={event => change(line.id, { locationId: event.target.value })}><option value="">Auswählen</option>{locations.map(location => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
          <label>Anzahl<input required type="number" min="1" step="1" value={line.packageCount} onChange={event => change(line.id, { packageCount: event.target.value })}/></label>
          <label>Inhalt je Verpackung<input required type="number" min="0.001" step="any" value={line.packSize} onChange={event => change(line.id, { packSize: event.target.value })}/></label>
          <label>Einheit<select required value={line.packUnit} onChange={event => change(line.id, { packUnit: event.target.value })}><option value="">Auswählen</option><option value="g">g</option><option value="ml">ml</option><option value="pieces">Stück</option></select></label>
          <label>Angebot<select value={line.onOffer} onChange={event => change(line.id, { onOffer: event.target.value })}><option value="">Unbekannt</option><option value="yes">Ja</option><option value="no">Nein</option></select></label>
        </>}
        <Button type="button" disabled={lines.length === 1} onClick={() => setLines(previous => previous.filter(item => item.id !== line.id))}>Position entfernen</Button>
      </fieldset>)}
      <Button type="button" onClick={() => setLines(previous => [...previous, newLine()])}>Position hinzufügen</Button>
      {discounts.length > 0 && <fieldset>
        <legend>Erkannte Rabatte zuordnen</legend>
        <p>Trage die Positionsbeträge vor diesen Rabatten ein. Zugeordnete Rabatte werden beim Speichern einmal abgezogen.</p>
        {discounts.map((discount, index) => {
          const value = discountTargets.get(discount.id) ?? '';
          const targetExists = value === 'coupon' || lines.some(line => value === `line:${line.id}`);
          return <label key={discount.id}>
            Rabatt {index + 1}: {discount.description || 'Ohne Bezeichnung'} ({discount.amount} €)
            <select required value={targetExists ? value : ''} onChange={event => {
              const target = event.target.value;
              setDiscountTargets(previous => new Map(previous).set(discount.id, target));
            }}>
              <option value="">Auswählen</option>
              <option value="coupon">Gesamtgutschein</option>
              {lines.map((line, position) => <option key={line.id} value={`line:${line.id}`}>
                Position {position + 1}: {line.description || 'Ohne Bezeichnung'}
              </option>)}
            </select>
          </label>;
        })}
      </fieldset>}
      {initialDraft && <label>Gesamtbetrag laut Kassenbon (€)<input required inputMode="decimal" value={expectedTotal} onChange={event => setExpectedTotal(event.target.value)}/></label>}
      <label>Gesamtgutschein (€)<input required inputMode="decimal" value={coupon} onChange={event => setCoupon(event.target.value)}/></label>
      <label><input type="checkbox" checked={allowDuplicate} onChange={event => setAllowDuplicate(event.target.checked)}/> Auch bei identischem Einkauf speichern</label>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <Button type="button" disabled={busy} onClick={onCancel}>Abbrechen</Button>
    <Button type="submit" disabled={busy}>Einkauf speichern</Button>
  </form>;
}
