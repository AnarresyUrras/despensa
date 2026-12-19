import { useState } from 'react';
import { LocationSelect } from '../../components/ui/LocationSelect.jsx';
import { StockPackageFields } from './StockPackageFields.jsx';
import { Plus, X } from 'lucide-react';
import { badgeStyle } from '../../components/ui/presentation.js';
import { today } from '../../utils/dates.js';
import { buildProductConsumptionChange } from '../../domain/inventory/productConsumptionChange.js';
import { ConsumptionRuleFields } from './ConsumptionRuleEditor.jsx';

export function ScannedStockReview({ scanned, effectiveScanLocationId, setScanLocationId, locations, scanQty, setScanQty, setScanned, saveScanned, connection }) {
  const draft = scanned.consumptionDraft ?? null;
  const [error, setError] = useState('');
  function submit(event) {
    event.preventDefault();
    let change;
    try {
      if (!scanned.knownId) change = buildProductConsumptionChange({ draft, unit: 'Packungen', available: Boolean(connection?.available && globalThis.navigator?.onLine !== false) });
    } catch (failure) {
      setError(failure.message);
      return;
    }
    setError('');
    saveScanned(change);
  }
  return (
    <form className="inventory-scan-review" role="group" aria-label="Gescanntes Produkt" onSubmit={submit}>
      <div className="inventory-scan-product">
        <b>{scanned.name}</b>{' '}
        <small className="muted">EAN {scanned.ean}</small>
        {scanned.knownId && (
          <span style={badgeStyle('info')}>bereits im Vorrat</span>
        )}
      </div>

      {scanned.knownId ? (
        <small className="muted">Wird am bisherigen Lagerort ergänzt.</small>
      ) : (
        <label className="inventory-scan-category">
          Lagerort
          <LocationSelect locations={locations} value={effectiveScanLocationId} onChange={event => setScanLocationId(event.target.value)}/>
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
          Anzahl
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
          <Plus size={16} aria-hidden="true"/> Im Bestand speichern
        </button>
        <button
          type="button"
          className="secondary inventory-scan-discard"
          title="Verwerfen"
          aria-label="Gescanntes Produkt verwerfen"
          onClick={() => setScanned(null)}
        >
          <X size={18} aria-hidden="true"/>
        </button>
      </div>
    </form>
  );
}
