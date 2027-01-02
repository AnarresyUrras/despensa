import { alphabetical } from '../../utils/alphabetical.js';
import { useState } from 'react';
import { useInventoryLocale, localizeConstraint, clearConstraint } from './inventoryLocale.js';
import { additionalPantryLocations, isExistingStockPayload } from '../../domain/normalizedExistingStock.js';
import { isReservedPantryLocationName } from '../../domain/pantryLocationRename.js';
import { remainingFromPercentage } from './stockPackageRules.js';
import { groupKitchenLocationOptions } from '../../domain/kitchenLocationPresentation.js';

export function ExistingStockForm({ products, stock, locations, save, close, initialProductId = '', initialLocationId = '', locationId, onLocationChange, onEditPlacement, onEditProduct, kitchenLayout }) {
  const { t, formats } = useInventoryLocale();
  const [form, set] = useState({ productId: initialProductId, locationId: initialLocationId, closed: '1', opened: '0',
    percent: '', min: '0', expiry: '' });
  const [error, setError] = useState(false);
  const product = products.find(item => item.id === form.productId);
  const destinations = product ? additionalPantryLocations(locations, stock, product.id) : [];
  const selectableLocations = onEditPlacement && product ? locations.filter(location => !isReservedPantryLocationName(location.canonicalName ?? location.name)) : destinations;
  const groups = groupKitchenLocationOptions(selectableLocations, kitchenLayout, t('inventory.location.unmapped'), formats.locale);
  const destination = locationId ?? form.locationId;
  const selected = selectableLocations.some(item => item.id === destination) ? destination : '';
  const occupied = stock.filter(item => item.productId === product?.id && item.locationId === selected);
  const knownOpen = product?.packSize != null && Number(form.opened) > 0;
  const change = (key, value) => {
    if (key === 'locationId' && onLocationChange) onLocationChange(value);
    set(previous => ({ ...previous, [key]: value, ...(key === 'productId' ? { percent: '' } : {}) }));
    setError(false);
  };
  function submit(event) {
    event.preventDefault();
    const closed = Number(form.closed);
    const opened = Number(form.opened);
    const estimate = knownOpen && form.percent !== '';
    const remaining = estimate ? remainingFromPercentage(product.packSize, opened, form.percent) : null;
    const payload = {
      productId: product?.id, locationId: selected, stockUnit: product?.stockUnit,
      packSize: product?.packSize, packUnit: product?.packUnit, closed, opened, openedRemaining: remaining,
      remainingEstimated: estimate, min: Number(form.min), expiry: form.expiry
    };
    if (!selected || occupied.length || !isExistingStockPayload(payload)) { setError(true); return; }
    save(payload, close);
  }
  const input = (key, label, props) => <label>{t(label)}
    <input {...props} value={form[key]} onChange={event => change(key, event.target.value)}/>
  </label>;

  return <form className="form-card card inventory-manual-form" aria-label={t('inventory.existing.title')} onSubmit={submit} onInvalid={event => localizeConstraint(event, t)} onInput={clearConstraint}>
    <h2>{t('inventory.existing.title')}</h2>
    <p>{t('inventory.existing.description')}</p>
    <div className="form-grid">
      <label>{t('inventory.form.product')}
        <select required value={form.productId} onChange={event => change('productId', event.target.value)}>
          <option value="">{t('inventory.existing.selectProduct')}</option>
          {alphabetical(products, formats.locale).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      {product && onEditProduct && <button type="button" className="secondary" onClick={event => onEditProduct(product,event.currentTarget)}>{t('catalog.full.open')}</button>}
      <label>{t('inventory.existing.destination')}
        <select required value={selected} disabled={!product || !selectableLocations.length} onChange={event => change('locationId', event.target.value)}>
          <option value="">{t('inventory.existing.selectLocation')}</option>
          {groups.map(group => <optgroup key={group.id} label={group.label}>{group.options.map(item => <option key={item.id} value={item.id}>{item.displayName ?? item.name}</option>)}</optgroup>)}
        </select>
      </label>
      {!occupied.length && <>{input('closed', 'inventory.form.closed', { type: 'number', min: 0 })}
      {input('opened', 'inventory.form.opened', { type: 'number', min: 0 })}
      {knownOpen && input('percent', 'inventory.form.remainingPercent', { type: 'number', min: 0, max: 100, step: 'any' })}
      {input('min', 'inventory.form.minimum', { type: 'number', min: 0 })}
      {input('expiry', 'inventory.form.optionalExpiry', { type: 'date' })}</>}
    </div>
    {product && !selectableLocations.length && <p>{t('inventory.existing.noLocation')}</p>}
    {occupied.length > 0 && <p role="status">{t(occupied.length === 1 ? 'inventory.entry.occupied' : 'inventory.entry.ambiguousPlacement')}</p>}
    {error && <p role="alert">{t('inventory.existing.invalid')}</p>}
    <div className="inventory-manual-actions">
       {occupied.length > 0 ? <button type="button" className="primary" disabled={occupied.length !== 1}
        onClick={() => onEditPlacement?.(occupied[0].id, selected)}>{t('inventory.entry.editPlacement')}</button>
      : <button className="primary" disabled={!selected}>{t('inventory.entry.save')}</button>}
      <button type="button" className="secondary" onClick={close}>{t('inventory.entry.close')}</button>
    </div>
  </form>;
}
