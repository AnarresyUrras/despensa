import { alphabetical } from '../../utils/alphabetical.js';
import {
  isNormalizedRestockItem, normalizedRestockCheck, normalizedRestockPurchaseRemaining,
  normalizedRestockTarget, normalizedRestockUnit, prepareNormalizedRestockMutation
} from '../../domain/normalizedRestockShopping.js';
import { useAppLocale } from '../../i18n/appLocale.js';
import { useState } from 'react';
import { shoppingNumber } from './shoppingPresentation.js';
import { LocationSelect } from '../../components/ui/LocationSelect.jsx';
import { translateStockUnitGerman } from '../../constants/stockUnitLabels.js';
import { STOCK_UNITS, CATALOG_UNITS } from '../../constants/units.js';
import { prepareReviewedShoppingPurchase, reviewedPurchaseRemaining, shoppingPurchaseExpectation, shoppingStockSelection } from '../../domain/reviewedShoppingPurchase.js';

import {
  normalizedCatalogPlacementTarget,
  normalizedRecipeNewProductTarget,
  normalizedRecipePackageDetails,
  normalizedRecipePurchaseRemaining,
  normalizedRecipePurchaseTarget,
  prepareNormalizedRecipePurchase
} from '../../domain/normalizedRecipePurchase.js';

export function ReviewedPurchaseForm({ item, stock, locations, purchaseData, disabled, onCancel, onConfirm, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  const normalized = purchaseData?.storageVersion === 2;
  const [expectedRow] = useState(() => normalized ? purchaseData.shopping.find(row => row.id === item.id) : null);
  const restock = normalized && isNormalizedRestockItem(expectedRow);
  const [restockCheck] = useState(() => restock ? normalizedRestockCheck(purchaseData, expectedRow.id) : null);
  const [normalizedTarget, setNormalizedTarget] = useState(() => restock ? normalizedRestockTarget(purchaseData, expectedRow) : null);
  const displayUnit = restock ? t('spending.unit.' + normalizedRestockUnit(expectedRow.unit)) : item.unit;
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
  const unplacedProducts = normalized ? purchaseData.products.filter(product =>
    product.stockUnit && ((product.packSize > 0 && product.packUnit) ||
      (product.packSize === null && product.packUnit === null)) &&
    !stock.some(entry => entry.productId === product.id)
  ) : [];
  const choosingLocation = normalizedTarget?.existingProduct === true;
  const needsPackageDetails = normalizedTarget?.packSize === null && normalizedTarget?.packUnit === null;
  const packageDetails = needsPackageDetails ? normalizedRecipePackageDetails(target) : undefined;
  const purchaseTarget = () => choice === 'new' ? normalizedRecipeNewProductTarget(target)
    : choosingLocation ? { ...normalizedTarget, locationId: target.locationId } : normalizedTarget;
  const change = (key, value) => { setTarget(previous => ({ ...previous, [key]: value })); setError(''); };
  function choose(value) {
    setChoice(value);
    setError('');
    const catalogProduct = unplacedProducts.find(product => 'product:' + product.id === value);
    if (catalogProduct) {
      setNormalizedTarget(normalizedCatalogPlacementTarget(catalogProduct, ''));
      setTarget({ name: catalogProduct.name, locationId: '', expiry: '',
        unit: translateStockUnitGerman(catalogProduct.stockUnit), packSize: catalogProduct.packSize,
        packUnit: catalogProduct.packUnit === 'pieces' ? 'Stk' : catalogProduct.packUnit });
      return;
    }
    const selected = stock.find(entry => entry.id === value);
    if (normalized) setNormalizedTarget(selected ? normalizedRecipePurchaseTarget(purchaseData, value) : null);
    setTarget(selected ? shoppingStockSelection(selected, locations) :
      { stockId: null, name: item.name, locationId: '', unit: 'Packungen', packSize: '', packUnit: '', expiry: '' });
  }
  function submit(event) {
    event.preventDefault();
    setError('');
    try {
      const payload = restock ? prepareNormalizedRestockMutation(purchaseData,
        { mode: 'purchase', shopping: expectedRow, expectedCheck: restockCheck, target: normalizedTarget, packages: Number(packages) })
        : normalized ? prepareNormalizedRecipePurchase(purchaseData,
        { shopping: expectedRow, target: purchaseTarget(), packages, packageDetails }) :
        prepareReviewedShoppingPurchase(purchaseData, { ...target, shopping: expected, packages });
      if (!choice) return;
      onConfirm(payload, operationId);
    } catch (failure) {
      setError(failure.reason === 'shopping-changed' ? t('shopping.review.changed') :
        failure.reason === 'duplicate-product' ? t('shopping.review.duplicate') :
        t('shopping.review.invalid'));
    }
  }
  let remaining = null;
  try {
    if (choice) remaining = restock
      ? (normalizedTarget ? normalizedRestockPurchaseRemaining(expectedRow, Number(packages)) : null)
      : normalized ? normalizedRecipePurchaseRemaining(expectedRow, purchaseTarget(), Number(packages), packageDetails)
      : reviewedPurchaseRemaining(expected,
        { ...target, packSize: target.packSize === '' || target.packSize == null ? null : Number(target.packSize), packUnit: target.packUnit || null }, Number(packages));
  } catch { /* Do not preview an invalid or incomplete draft. */ }
  return <form className="card form-card" aria-label={t('shopping.review.label')} onSubmit={submit}>
    <h3>{t('shopping.review.heading', { name: expected.name })}</h3>
    <p>{t('shopping.review.hint', { count: shoppingNumber(formats, expected.qty), unit: displayUnit || '' })}</p>
    <fieldset disabled={disabled}>
      <div className="form-grid">
        {!expected.stockId && <label>{t('shopping.review.stockProduct')}<select required value={choice} onChange={event => choose(event.target.value)}>
          <option value="">{t('shopping.review.select')}</option><option value="new">{t('shopping.review.new')}</option>
          {alphabetical(stock, formats.locale).map(entry => <option key={entry.id} value={entry.id}>{entry.expiry ? t('shopping.review.entryWithExpiry', { name: entry.name, location: entry.displayLocation ?? entry.location, date: entry.expiry }) : t('shopping.review.entry', { name: entry.name, location: entry.displayLocation ?? entry.location })}</option>)}
          {alphabetical(unplacedProducts, formats.locale).map(product => <option key={product.id} value={'product:' + product.id}>{t('shopping.review.unplaced', { name: product.name })}</option>)}
        </select></label>}
        {choice === 'new' && <>
          <label>{t('shopping.review.name')}<input required value={target.name} onChange={event => change('name', event.target.value)}/></label>
          <label>{t('shopping.review.location')}<LocationSelect t={t} locations={locations} value={target.locationId} onChange={event => change('locationId', event.target.value)}/></label>
          <label>{t('shopping.review.stockUnit')}<select value={target.unit} onChange={event => change('unit', event.target.value)}>{STOCK_UNITS.map(unit => <option key={unit}>{unit}</option>)}</select></label>
        </>}
        {(choice === 'new' || needsPackageDetails) && <>
          <label>{t('shopping.review.packSize')}<input required={normalized} type="number" min="0.001" step="0.001" value={target.packSize ?? ''} onChange={event => change('packSize', event.target.value)}/></label>
          <label>{t('shopping.review.packUnit')}<select required={normalized} value={target.packUnit ?? ''} onChange={event => change('packUnit', event.target.value)}><option value="">{t('shopping.review.unknown')}</option>{CATALOG_UNITS.map(unit => <option key={unit}>{unit}</option>)}</select></label>
        </>}
        {choosingLocation && <label>{t('shopping.review.location')}<LocationSelect t={t} locations={locations} value={target.locationId} onChange={event => change('locationId', event.target.value)}/></label>}
        {choice && choice !== 'new' && <p>{t('shopping.review.selected', { name: target.name, amount: target.packSize == null ? t('shopping.review.unknownAmount') : shoppingNumber(formats, target.packSize), unit: target.packUnit ?? '' })}{target.expiry ? t('shopping.review.expiry', { date: target.expiry }) : ''}</p>}
        {choice && <label>{t('shopping.review.boughtUnits', { unit: restock ? displayUnit : target.unit })}<input required type="number" step="1" min="1" value={packages} onChange={event => { setPackages(event.target.value); setError(''); }}/></label>}
      </div>
      {normalized && stock.length === 0 && unplacedProducts.length === 0 && <p className="muted">{t('shopping.review.newHint')}</p>}
      {needsPackageDetails && <p className="muted">{t('shopping.review.packHint')}</p>}
      {choice && remaining === null && ['g', 'kg', 'ml', 'l', 'Stk'].includes(expected.unit) && <p className="muted">{normalized ? t('shopping.review.packRequired') : t('shopping.review.legacyPackRequired')}</p>}
      {remaining !== null && <p role="status">{remaining === 0 ? t('shopping.review.removed') : t('shopping.review.remaining', { count: shoppingNumber(formats, remaining), unit: displayUnit || '' })}</p>}
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="primary" disabled={!choice || remaining === null}>{t('shopping.review.submit')}</button>
      <button type="button" className="secondary" onClick={onCancel}>{t('common.actions.cancel')}</button>
    </fieldset>
  </form>;
}
