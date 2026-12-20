import { inventoryValidationText, useInventoryLocale } from './inventoryLocale.js';
import { useState } from 'react';
import { LocationSelect } from '../../components/ui/LocationSelect.jsx';
import { StockPackageFields } from './StockPackageFields.jsx';
import { Plus, X } from 'lucide-react';
import { badgeStyle } from '../../components/ui/presentation.js';
import { today } from '../../utils/dates.js';
import { buildProductConsumptionChange } from '../../domain/inventory/productConsumptionChange.js';
import { ConsumptionRuleFields } from './ConsumptionRuleEditor.jsx';

export function ScannedStockReview({ scanned, effectiveScanLocationId, setScanLocationId, locations, scanQty, setScanQty, setScanned, saveScanned, connection }) {
  const { t } = useInventoryLocale();
  const draft = scanned.consumptionDraft ?? null;
  const [error, setError] = useState('');
  function submit(event) {
    event.preventDefault();
    let change;
    try {
      if (!scanned.knownId) change = buildProductConsumptionChange({ draft, unit: 'Packungen', available: Boolean(connection?.available && globalThis.navigator?.onLine !== false) });
    } catch (failure) {
      setError(inventoryValidationText(failure, t));
      return;
    }
    setError('');
    saveScanned(change);
  }
  return (
    <form className="inventory-scan-review" role="group" aria-label={t('inventory.scan.review')} onSubmit={submit}>
      <div className="inventory-scan-product">
        <b>{scanned.name}</b>{' '}
        <small className="muted">{t('inventory.scan.ean', { code: scanned.ean })}</small>
        {scanned.knownId && (
          <span style={badgeStyle('info')}>{t('inventory.scan.alreadyInStock')}</span>
        )}
      </div>

      {scanned.knownId ? (
        <small className="muted">{t('inventory.scan.existingLocation')}</small>
      ) : (
        <label className="inventory-scan-category">
          {t('inventory.form.location')}
          <LocationSelect t={t} locations={locations} value={effectiveScanLocationId} onChange={event => setScanLocationId(event.target.value)}/>
        </label>
      )}

      {!scanned.knownId && <div className="form-grid">
        <StockPackageFields values={scanned} onChange={setScanned} showRemaining={false}/>
      </div>}
      {!scanned.knownId && connection && <ConsumptionRuleFields unit="Packungen" startDate={today()} draft={draft}
        available={connection.available && globalThis.navigator?.onLine !== false} onChange={next => { setScanned(previous => ({ ...previous, consumptionDraft: next })); setError(''); }}/>}
      {error && <p role="alert" className="inventory-consumption-error">{error}</p>}
      <div className="inventory-scan-controls">
        <label className="inventory-scan-quantity">
          {t('inventory.scan.quantity')}
          <input
            type="number"
            min="1"
            value={scanQty}
            onChange={e => setScanQty(e.target.value)}
          />
        </label>

        <button
          type="submit"
          className="primary inventory-scan-save"
        >
          <Plus size={16} aria-hidden="true"/> {t('inventory.entry.save')}
        </button>
        <button
          type="button"
          className="secondary inventory-scan-discard"
          title={t('inventory.scan.discard')}
          aria-label={t('inventory.scan.discardScanned')}
          onClick={() => setScanned(null)}
        >
          <X size={18} aria-hidden="true"/>
        </button>
      </div>
    </form>
  );
}
