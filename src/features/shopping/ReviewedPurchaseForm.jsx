import { useState } from 'react';
import { LocationSelect } from '../../components/ui/LocationSelect.jsx';
import { STOCK_UNITS, CATALOG_UNITS } from '../../constants/units.js';
import { prepareReviewedShoppingPurchase, reviewedPurchaseRemaining, shoppingPurchaseExpectation, shoppingStockSelection } from '../../domain/reviewedShoppingPurchase.js';

import {
  normalizedRecipeNewProductTarget,
  normalizedRecipePurchaseRemaining,
  normalizedRecipePurchaseTarget,
  prepareNormalizedRecipePurchase
} from '../../domain/normalizedRecipePurchase.js';

export function ReviewedPurchaseForm({ item, stock, locations, purchaseData, disabled, onCancel, onConfirm }) {
  const normalized = purchaseData?.storageVersion === 2;
  const [expectedRow] = useState(() => normalized ? purchaseData.shopping.find(row => row.id === item.id) : null);
  const [normalizedTarget, setNormalizedTarget] = useState(null);
  const [expected] = useState(() => shoppingPurchaseExpectation(item));
  const [operationId] = useState(() => crypto.randomUUID());
  const [choice, setChoice] = useState(item.stockId || '');
  const [target, setTarget] = useState(() => {
    const linked = stock.find(entry => entry.id === item.stockId);
    return linked ? shoppingStockSelection(linked, locations) :
      { stockId: null, name: item.name, locationId: '', unit: 'Packungen', packSize: '', packUnit: '', expiry: '' };
  });
  const [packages, setPackages] = useState('');
  const [error, setError] = useState('');
  const change = (key, value) => { setTarget(previous => ({ ...previous, [key]: value })); setError(''); };
  function choose(value) {
    setChoice(value);
    setError('');
    const selected = stock.find(entry => entry.id === value);
    if (normalized) setNormalizedTarget(selected ? normalizedRecipePurchaseTarget(purchaseData, value) : null);
    setTarget(selected ? shoppingStockSelection(selected, locations) :
      { stockId: null, name: item.name, locationId: '', unit: 'Packungen', packSize: '', packUnit: '', expiry: '' });
  }
  function submit(event) {
    event.preventDefault();
    setError('');
    try {
      const payload = normalized ? prepareNormalizedRecipePurchase(purchaseData,
        { shopping: expectedRow, target: choice === 'new' ? normalizedRecipeNewProductTarget(target) : normalizedTarget, packages }) :
        prepareReviewedShoppingPurchase(purchaseData, { ...target, shopping: expected, packages });
      if (!choice) return;
      onConfirm(payload, operationId);
    } catch (failure) {
      setError(failure.reason === 'shopping-changed' ? 'Die Einkaufsliste wurde geändert. Bitte öffne die Bestätigung erneut.' :
        failure.reason === 'duplicate-product' ? 'Dieses Produkt gibt es bereits. Bitte wähle den vorhandenen Vorrat aus.' :
        'Bitte prüfe Produkt, Lagerort, Packungsgröße und gekaufte Menge.');
    }
  }
  let remaining = null;
  try {
    if (choice) remaining = normalized
      ? normalizedRecipePurchaseRemaining(expectedRow, choice === 'new' ? normalizedRecipeNewProductTarget(target) : normalizedTarget, Number(packages))
      : reviewedPurchaseRemaining(expected,
        { ...target, packSize: target.packSize === '' || target.packSize == null ? null : Number(target.packSize), packUnit: target.packUnit || null }, Number(packages));
  } catch { /* Do not preview an invalid or incomplete draft. */ }
  return <form className="card form-card" aria-label="Manuellen Einkauf erfassen" onSubmit={submit}>
    <h3>{expected.name}: Einkauf erfassen</h3>
    <p>Benötigt: {expected.qty} {expected.unit || ''}. Gib an, was du tatsächlich gekauft hast. Erfasse diesen Einkauf nicht zusätzlich per Kassenbon.</p>
    <fieldset disabled={disabled}>
      <div className="form-grid">
        {!expected.stockId && <label>Produkt im Vorrat<select required value={choice} onChange={event => choose(event.target.value)}>
          <option value="">Bitte auswählen</option><option value="new">Neues Produkt</option>
          {stock.map(entry => <option key={entry.id} value={entry.id}>{entry.name} · {entry.location}{entry.expiry ? ' · MHD ' + entry.expiry : ''}</option>)}
        </select></label>}
        {choice === 'new' && <>
          <label>Produktname<input required value={target.name} onChange={event => change('name', event.target.value)}/></label>
          <label>Lagerort<LocationSelect locations={locations} value={target.locationId} onChange={event => change('locationId', event.target.value)}/></label>
          <label>Bestandseinheit<select value={target.unit} onChange={event => change('unit', event.target.value)}>{STOCK_UNITS.map(unit => <option key={unit}>{unit}</option>)}</select></label>
          <label>Füllmenge je Einheit<input type="number" min="0.001" step="0.001" value={target.packSize} onChange={event => change('packSize', event.target.value)}/></label>
          <label>Füllmengeneinheit<select value={target.packUnit} onChange={event => change('packUnit', event.target.value)}><option value="">Unbekannt</option>{CATALOG_UNITS.map(unit => <option key={unit}>{unit}</option>)}</select></label>
        </>}
        {choice && choice !== 'new' && <p>{target.name} · {target.packSize ?? 'Unbekannte Füllmenge'} {target.packUnit ?? ''} je Einheit{target.expiry ? ' · MHD ' + target.expiry : ''}</p>}
        {choice && <label>Gekaufte Einheiten ({target.unit})<input required type="number" step="1" min="1" value={packages} onChange={event => { setPackages(event.target.value); setError(''); }}/></label>}
      </div>
      {normalized && stock.length === 0 && <p className="muted">Für diesen Einkauf kannst du ein neues Produkt anlegen.</p>}
      {choice && remaining === null && ['g', 'kg', 'ml', 'l', 'Stk'].includes(expected.unit) && <p className="muted">Für diese Rezeptmenge wird eine passende Füllmenge je Einheit benötigt. Bei einem vorhandenen Produkt ergänze die Füllmenge gegebenenfalls im Vorrat.</p>}
      {remaining !== null && <p role="status">{remaining === 0 ? 'Der Listeneintrag wird entfernt.' : 'Noch benötigt: ' + remaining + ' ' + (expected.unit || '')}</p>}
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="primary" disabled={!choice || remaining === null}>Einkauf bestätigen</button>
      <button type="button" className="secondary" onClick={onCancel}>Abbrechen</button>
    </fieldset>
  </form>;
}
