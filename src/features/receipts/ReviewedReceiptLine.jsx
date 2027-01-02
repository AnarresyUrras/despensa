import { alphabetical } from '../../utils/alphabetical.js';
import { useAppLocale } from '../../i18n/appLocale.js';
import { LocationSelect } from '../../components/ui/LocationSelect.jsx';
import { STOCK_UNITS, CATALOG_UNITS } from '../../constants/units.js';
import { eligibleReceiptShopping, newReceiptStockTarget } from '../../domain/receipts/reviewedReceiptPurchase.js';
import { reviewedPurchaseRemaining, shoppingPurchaseExpectation, shoppingStockSelection } from '../../domain/reviewedShoppingPurchase.js';

export function ReviewedReceiptLine({ item, items, data, onChange, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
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
    <label>{t('receipts.line.captureAs')}<select value={item.destination} onChange={event => onChange({
      target, destination: event.target.value, ...(event.target.value === 'expense' ? { shopping: null } : {})
    })}>
      <option value="">{t('receipts.line.select')}</option>
      <option value="stock">{t('receipts.line.toStock')}</option>
      <option value="expense">{t('receipts.line.expenseOnly')}</option>
    </select></label>
    {item.destination !== 'expense' && <>
      <label>{t('receipts.line.shopping')}<select value={item.shopping?.id ?? ''} onChange={event => selectShopping(event.target.value)}>
        <option value="">{t('receipts.line.noShopping')}</option>
        {item.shopping && !shopping.some(entry => entry.id === item.shopping.id) && <option value={item.shopping.id}>{t('receipts.line.unavailableNamed', { name: item.shopping.name })}</option>}
        {alphabetical(shopping, formats.locale).map(entry => <option key={entry.id} value={entry.id}>{t('receipts.line.shoppingOption', { name: entry.name, count: formats.formatNumber(entry.qty, { maximumSignificantDigits: 17, useGrouping: false }), unit: entry.unit || '' })}</option>)}
      </select></label>
      <label>{t('receipts.line.stockProduct')}<select value={target.stockId ?? 'new'} disabled={!!item.shopping?.stockId}
        onChange={event => {
          const selected = data.stock.find(entry => entry.id === event.target.value);
          onChange({ target: selected ? shoppingStockSelection(selected, data.categories) : newReceiptStockTarget(item.description) });
        }}>
        <option value="new">{t('receipts.line.newProduct')}</option>
        {target.stockId && !selectedStock && <option value={target.stockId}>{t('receipts.line.unavailable')}</option>}
        {alphabetical(data.stock, formats.locale).map(entry => <option key={entry.id} value={entry.id}>{entry.expiry ? t('receipts.line.stockOptionExpiry', { name: entry.name, location: entry.location, date: entry.expiry }) : t('receipts.line.stockOption', { name: entry.name, location: entry.location })}</option>)}
      </select></label>
      {!target.stockId ? <>
        <label>{t('receipts.line.name')}<input value={target.name} onChange={event => setTarget({ name: event.target.value })}/></label>
        <label>{t('receipts.field.location')}<LocationSelect t={t} locations={data.categories} value={target.locationId} onChange={event => setTarget({ locationId: event.target.value })}/></label>
        <label>{t('receipts.line.stockUnit')}<select value={target.unit} onChange={event => setTarget({ unit: event.target.value })}>{STOCK_UNITS.map(unit => <option key={unit}>{unit}</option>)}</select></label>
        <label>{t('receipts.line.packSize')}<input type="number" min="0.001" step="0.001" value={target.packSize ?? ''} onChange={event => setTarget({ packSize: event.target.value })}/></label>
        <label>{t('receipts.line.packUnit')}<select value={target.packUnit ?? ''} onChange={event => setTarget({ packUnit: event.target.value })}><option value="">{t('receipts.line.unknown')}</option>{CATALOG_UNITS.map(unit => <option key={unit}>{unit}</option>)}</select></label>
      </> : <p>{t('receipts.line.selectedStock', { name: target.name, location: data.categories.find(location => location.id === target.locationId)?.name ?? '', size: target.packSize ?? t('receipts.line.unknownPack'), unit: target.packUnit ?? '' })}</p>}
      <label>{t('receipts.line.bought', { unit: target.unit })}<input type="number" min="1" step="1" value={item.packages ?? ''} onChange={event => onChange({ packages: event.target.value })}/></label>
      {item.quantity && <p>{t('receipts.line.ocrQty', { quantity: item.quantity, unit: item.unit || '' })}</p>}
      {remaining !== null && <p>{remaining === 0 ? t('receipts.line.shoppingComplete') : t('receipts.line.shoppingRemaining', { count: formats.formatNumber(remaining, { maximumSignificantDigits: 17, useGrouping: false }), unit: item.shopping.unit || '' })}</p>}
    </>}
  </>;
}
