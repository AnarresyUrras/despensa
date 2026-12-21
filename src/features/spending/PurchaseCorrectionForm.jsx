import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { getStorageLocationLabel } from '../../domain/storageLocations.js';

export function purchaseCorrectionStock(data, purchase, translateLocation) {
  const productById = new Map(data.products.map(product => [product.id, product]));
  const locationById = new Map(data.locations.map(location => [location.id, location]));
  const placementKey = ({ productId, locationId }) => JSON.stringify([productId, locationId]);
  const linked = new Set(purchase.lines.filter(line => line.productId && line.locationId).map(placementKey));
  const counts = new Map();
  for (const stock of data.stock) {
    const key = placementKey(stock);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return data.stock.flatMap(expected => {
    const product = productById.get(expected.productId);
    const location = locationById.get(expected.locationId);
    const key = placementKey(expected);
    return product && location && linked.has(key) && counts.get(key) === 1
      ? [{ expected, name: product.name, location: getStorageLocationLabel(location, translateLocation) }]
      : [];
  });
}

export function PurchaseCorrectionForm({ purchase, rows, onSubmit, onCancel, t, formats }) {
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const [values, setValues] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const valid = value => /^\d+$/u.test(value) && Number.isSafeInteger(Number(value));
  const changes = rows.flatMap(({ expected }) => {
    const value = values[expected.id];
    return typeof value === 'string' && valid(value) && Number(value) !== expected.closed
      ? [{ expected, closed: Number(value) }] : [];
  });
  const canAdjust = changes.length > 0 && changes.length <= 100 &&
    Object.values(values).every(value => value === '' || valid(value));
  async function submit(stockAdjustments) {
    if (busy) return;
    setBusy(true);
    setError(false);
    try {
      if (!await onSubmit({ id: purchase.id, expected: purchase, stockAdjustments })) setError(true);
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  return <form className="card form-card" aria-label={t('spending.correction.title')} onSubmit={event => {
    event.preventDefault();
    if (canAdjust) void submit(changes);
  }}>
    <h2 ref={heading} tabIndex={-1}>{t('spending.correction.title')}</h2>
    <p>{purchase.description || purchase.store} · {formats.formatEur(purchase.totalCents / 100)}</p>
    <p>{t('spending.correction.explanation')}</p>
    {rows.length ? <fieldset disabled={busy}>
      <legend>{t('spending.correction.closedAfterCount')}</legend>
      <div className="form-grid">
        {rows.map(({ expected, name, location }) => <label key={expected.id}>
          {t('spending.correction.stockRow', { name, location, count: formats.formatNumber(expected.closed) })}
          <input type="number" min="0" max={Number.MAX_SAFE_INTEGER} step="1" inputMode="numeric"
            value={values[expected.id] ?? ''} onChange={event => {
              const { value } = event.target;
              setValues(previous => ({ ...previous, [expected.id]: value }));
            }}/>
        </label>)}
      </div>
    </fieldset> : <p>{t('spending.correction.noStock')}</p>}
    {error && <p role="alert">{t('spending.correction.notApplied')}</p>}
    <div className="form-actions">
      <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>{t('common.actions.cancel')}</Button>
      <Button type="button" variant="outline" disabled={busy} onClick={() => void submit([])}>{t('spending.correction.financeOnly')}</Button>
      {rows.length > 0 && <Button type="submit" disabled={busy || !canAdjust}>{t('spending.correction.financeAndStock')}</Button>}
    </div>
  </form>;
}
