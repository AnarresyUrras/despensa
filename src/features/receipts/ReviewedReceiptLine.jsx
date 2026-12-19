import { LocationSelect } from '../../components/ui/LocationSelect.jsx';
import { STOCK_UNITS, CATALOG_UNITS } from '../../constants/units.js';
import { eligibleReceiptShopping, newReceiptStockTarget } from '../../domain/receipts/reviewedReceiptPurchase.js';
import { reviewedPurchaseRemaining, shoppingPurchaseExpectation, shoppingStockSelection } from '../../domain/reviewedShoppingPurchase.js';

export function ReviewedReceiptLine({ item, items, data, onChange }) {
  const shopping = eligibleReceiptShopping(data);
  const target = item.target ?? newReceiptStockTarget(item.description);
  const selectedStock = data.stock.find(entry => entry.id === target.stockId);
  const setTarget = changes => onChange({ target: { ...target, ...changes } });
  function selectShopping(id) {
    const selected = shopping.find(entry => entry.id === id);
    const stock = selected?.stockId && data.stock.find(entry => entry.id === selected.stockId);
    onChange({ target, shopping: selected ? shoppingPurchaseExpectation(selected) : null,
      ...(stock ? { target: shoppingStockSelection(stock, data.categories), destination: 'stock' } : {}) });
  }
  const sameMatch = items.filter(line => line.destination === 'stock' && line.shopping?.id === item.shopping?.id &&
    JSON.stringify(line.target) === JSON.stringify(item.target));
  const allQuantitiesReviewed = sameMatch.every(line => Number.isSafeInteger(Number(line.packages)) && Number(line.packages) > 0);
  let remaining = null;
  try {
    if (item.shopping && item.destination === 'stock' && allQuantitiesReviewed) remaining = reviewedPurchaseRemaining(item.shopping, {
      ...target, packSize: target.packSize === '' || target.packSize == null ? null : Number(target.packSize),
      packUnit: target.packUnit || null
    }, sameMatch.reduce((sum, line) => sum + Number(line.packages), 0));
  } catch { /* Incomplete draft: no preview. */ }

  return <>
    <label>Erfassen als<select value={item.destination} onChange={event => onChange({
      target, destination: event.target.value, ...(event.target.value === 'expense' ? { shopping: null } : {})
    })}>
      <option value="">Bitte auswählen</option>
      <option value="stock">In Vorrat übernehmen</option>
      <option value="expense">Nur Ausgabe erfassen</option>
    </select></label>
    {item.destination !== 'expense' && <>
      <label>Einkaufsliste<select value={item.shopping?.id ?? ''} onChange={event => selectShopping(event.target.value)}>
        <option value="">Nicht auf der Einkaufsliste</option>
        {item.shopping && !shopping.some(entry => entry.id === item.shopping.id) && <option value={item.shopping.id}>{item.shopping.name} (nicht mehr verfügbar)</option>}
        {shopping.map(entry => <option key={entry.id} value={entry.id}>{entry.name} · {entry.qty} {entry.unit || ''}</option>)}
      </select></label>
      <label>Produkt im Vorrat<select value={target.stockId ?? 'new'} disabled={!!item.shopping?.stockId}
        onChange={event => {
          const selected = data.stock.find(entry => entry.id === event.target.value);
          onChange({ target: selected ? shoppingStockSelection(selected, data.categories) : newReceiptStockTarget(item.description) });
        }}>
        <option value="new">Neues Produkt</option>
        {target.stockId && !selectedStock && <option value={target.stockId}>Nicht mehr verfügbar</option>}
        {data.stock.map(entry => <option key={entry.id} value={entry.id}>{entry.name} · {entry.location}{entry.expiry ? ' · MHD ' + entry.expiry : ''}</option>)}
      </select></label>
      {!target.stockId ? <>
        <label>Produktname<input value={target.name} onChange={event => setTarget({ name: event.target.value })}/></label>
        <label>Lagerort<LocationSelect locations={data.categories} value={target.locationId} onChange={event => setTarget({ locationId: event.target.value })}/></label>
        <label>Bestandseinheit<select value={target.unit} onChange={event => setTarget({ unit: event.target.value })}>{STOCK_UNITS.map(unit => <option key={unit}>{unit}</option>)}</select></label>
        <label>Füllmenge je Einheit<input type="number" min="0.001" step="0.001" value={target.packSize ?? ''} onChange={event => setTarget({ packSize: event.target.value })}/></label>
        <label>Füllmengeneinheit<select value={target.packUnit ?? ''} onChange={event => setTarget({ packUnit: event.target.value })}><option value="">Unbekannt</option>{CATALOG_UNITS.map(unit => <option key={unit}>{unit}</option>)}</select></label>
      </> : <p>{target.name} · {data.categories.find(location => location.id === target.locationId)?.name} · {target.packSize ?? 'Unbekannte Füllmenge'} {target.packUnit ?? ''} je Einheit</p>}
      <label>Gekaufte Bestandseinheiten ({target.unit})<input type="number" min="1" step="1" value={item.packages ?? ''} onChange={event => onChange({ packages: event.target.value })}/></label>
      {item.quantity && <p>OCR-Menge: {item.quantity} {item.unit}. Bitte tatsächliche Bestandseinheiten eintragen.</p>}
      {remaining !== null && <p>{remaining === 0 ? 'Einkaufslisteneintrag erfüllt' : `Noch benötigt: ${remaining} ${item.shopping.unit || ''}`}</p>}
    </>}
  </>;
}
