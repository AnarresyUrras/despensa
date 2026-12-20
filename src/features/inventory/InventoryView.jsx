import { NormalizedProductEditForm } from './NormalizedProductEditForm.jsx';
import { useId, useRef, useState, useSyncExternalStore } from 'react';
import { StockPlacementFields } from './StockPlacementFields.jsx';
import { StockFreezerTransfer } from './StockFreezerTransfer.jsx';
import { stockFreezerBox } from '../../domain/stockFreezerPlacement.js';
import { effectiveLocationId } from '../../domain/legacyLocationSelection.js';
import { ScanLine, Plus, X, Minus, Archive, ChevronDown, ChevronUp, ChevronRight, FolderPlus, SlidersHorizontal, Package, PackageOpen, House } from 'lucide-react';
import { STOCK_UNITS } from '../../constants/units.js';
import { normName } from '../../utils/names.js';
import { StockPackageFields } from './StockPackageFields.jsx';
import { normalizePackageMetadata } from './stockPackageRules.js';
import { ActivityView } from '../activity/ActivityView.jsx';
import { InventoryLocationActions } from './InventoryLocationActions.jsx';
import { InventoryProductActions } from './InventoryProductActions.jsx';
import { InventoryProductStatus } from './InventoryProductStatus.jsx';
import { filterInventoryGroups } from './inventoryPresentation.js';
import { KitchenLayoutView } from './KitchenLayoutView.jsx';
import { ConnectedConsumptionRule } from './ConnectedConsumptionRule.jsx';
import { useHouseholdConsumptionRules } from './useHouseholdConsumptionRules.js';
import { ConsumptionRuleFields } from './ConsumptionRuleEditor.jsx';
import { ProductEditForm } from './ProductEditForm.jsx';
import { ScannedStockReview } from './ScannedStockReview.jsx';
import { buildProductConsumptionChange } from '../../domain/inventory/productConsumptionChange.js';
import { today } from '../../utils/dates.js';
import './inventory.css';

const desktopQuery = '(min-width: 768px)';
const isDesktop = () => globalThis.matchMedia?.(desktopQuery).matches ?? false;
function subscribeDesktop(notify) {
  const query = globalThis.matchMedia?.(desktopQuery);
  query?.addEventListener?.('change', notify);
  return () => query?.removeEventListener?.('change', notify);
}
const mobileSnapshot = () => false;

export function InventoryView({
  stockView, viewControl, renderDesktopViewControl, setStockView, onScan, showStockForm, setShowStockForm,
  effectiveScanLocationId, setScanLocationId, locations, freezerLayouts = [], scanned, saveScanned, scanQty, setScanQty, setScanned,
  stockForm, setStockForm, addStock, stockCount, search = '', searchBox, addCategory,
  stockGroups, deleteCategory, isEditing, fields, cancelEdit, saveStock, normalizedStockEdit, normalizedFreezerLayouts = [], onMoveStockToFreezer,
  consumeStock, startEdit, deleteStock, stockLog, kitchenLayout, onSaveKitchenLayout, consumptionConnection: rawConsumptionConnection, isRestockListed, onAddRestock
}) {
  const [expandedLocations, setExpandedLocations] = useState([]);
  const placements = onMoveStockToFreezer ? normalizedFreezerLayouts : freezerLayouts;
  const canMoveToFreezer = Boolean(onMoveStockToFreezer && placements.some(layout => layout.compartments.length > 0));
  const [productView, setProductView] = useState('products');
  const desktop = useSyncExternalStore(subscribeDesktop, isDesktop, mobileSnapshot);
  const desktopKitchen = desktop && productView === 'kitchen' && stockView === 'stock';
  const kitchenActive = productView === 'kitchen';

  function selectDesktopView(view) {
    setProductView(view === 'kitchen' ? 'kitchen' : 'products');
    setStockView?.(view === 'kitchen' ? 'stock' : view);
  }
  const [kitchenDraft, setKitchenDraft] = useState(null);
  const [locationFilter, setLocationFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [consumptionError, setConsumptionError] = useState('');
  const snapshot = useHouseholdConsumptionRules({ ...rawConsumptionConnection, enabled: stockView === 'stock' && stockCount > 0 });
  const consumptionConnection = rawConsumptionConnection ? {
    ...rawConsumptionConnection, available: rawConsumptionConnection.available && snapshot.online, snapshot
  } : undefined;
  const filterPanelId = useId();
  const filterTriggerRef = useRef(null);
  const selectedLocation = stockGroups.some(group => `location:${group.cat.id}` === locationFilter)
    ? locationFilter : 'all';
  const activeFilterCount = Number(selectedLocation !== 'all') + Number(statusFilter !== 'all');
  const filtering = Boolean(search) || activeFilterCount > 0;
  const { visibleGroups, matchCount } = filterInventoryGroups(stockGroups, {
    search, location: selectedLocation, status: statusFilter, isEditing
  });

  function submitStock(event) {
    event.preventDefault();
    let change;
    try {
      change = buildProductConsumptionChange({ draft: stockForm.consumptionDraft, unit: stockForm.unit, available: Boolean(consumptionConnection?.available && globalThis.navigator?.onLine !== false) });
    } catch (error) {
      setConsumptionError(error.message);
      return;
    }
    setConsumptionError('');
    addStock(event, change);
  }

  function toggleLocation(id) {
    setExpandedLocations(previous => previous.includes(id)
      ? previous.filter(locationId => locationId !== id)
      : [...previous, id]);
  }

  const inventoryFilters = (
    <div className="inventory-search-filters">
      {searchBox('Produkt suchen…')}
      <button ref={filterTriggerRef} type="button" className="secondary inventory-filter-toggle"
        aria-label={activeFilterCount ? `Filter (${activeFilterCount} aktiv)` : 'Filter'}
        aria-expanded={filtersOpen} aria-controls={filterPanelId}
        data-active={activeFilterCount > 0}
        onClick={() => setFiltersOpen(previous => !previous)}>
        <SlidersHorizontal size={19} aria-hidden="true"/>
        {activeFilterCount > 0 && <span className="inventory-filter-count" aria-hidden="true">{activeFilterCount}</span>}
      </button>
      <div id={filterPanelId} className="inventory-filter-panel" data-open={filtersOpen} onKeyDown={event => {
        if (event.key === 'Escape' && filtersOpen && filterTriggerRef.current?.getClientRects().length) {
          event.preventDefault();
          setFiltersOpen(false);
          filterTriggerRef.current.focus();
        }
      }}>
        <div className="inventory-filter-controls">
          <label>
            <span className="inventory-filter-label">Lagerort filtern</span>
            <select value={selectedLocation} onChange={event => setLocationFilter(event.target.value)}>
              <option value="all">Alle Lagerorte</option>
              {stockGroups.map(({ cat }) => (
                <option key={cat.id} value={`location:${cat.id}`}>{cat.name}</option>
              ))}
            </select>
          </label>
          <label>
            <span className="inventory-filter-label">Produktstatus</span>
            <select value={statusFilter} onChange={event => setStatusFilter(event.target.value)}>
              <option value="all">Alle Produkte</option>
              <option value="opened">Geöffnet</option>
              <option value="low">Unter Mindestbestand</option>
              <option value="expiry">MHD beachten</option>
            </select>
          </label>
        </div>
        {(selectedLocation !== 'all' || statusFilter !== 'all') && (
          <button type="button" className="secondary inventory-reset-filters" onClick={() => {
            setLocationFilter('all');
            setStatusFilter('all');
          }}>Filter zurücksetzen</button>
        )}
      </div>
      {filtering && (
        <p className="muted inventory-match-count" role="status">{matchCount} von {stockCount} Produkten</p>
      )}
    </div>
  );

  const inventoryResults = (
    <>
      {filtering && matchCount === 0 && !visibleGroups.some(group => group.items.length === 0) && (
        <p className="card inventory-no-matches">Keine passenden Produkte.</p>
      )}

      {filtering && visibleGroups.some(group => group.items.length > group.matchCount) && (
        <p className="muted inventory-match-count">Aktive Bearbeitung bleibt sichtbar.</p>
      )}

      <div className="inventory-locations-grid">
      {visibleGroups.map(({ cat, items, virtual }) => {
        const editing = items.some(item => isEditing(item.id));
        const expanded = filtering || editing || expandedLocations.includes(cat.id);
        const contentId = `inventory-location-${encodeURIComponent(cat.id)}`;

        return (
          <section key={cat.id} className={`inventory-location card${expanded ? ' inventory-location--expanded' : ''}`} aria-labelledby={`${contentId}-heading`}>
            <div className="inventory-location-header">
              <Archive className="inventory-location-icon" size={20} aria-hidden="true"/>
              <div className="inventory-location-title">
                <h3 id={`${contentId}-heading`}>{cat.name}</h3>
                <small className="muted">{items.length} {items.length === 1 ? 'Produkt' : 'Produkte'}</small>
              </div>
              <div className="inventory-location-actions">
                <button
                  type="button"
                  className="secondary inventory-location-action inventory-location-toggle"
                  aria-label={`Lagerort ${cat.name}`}
                  aria-expanded={expanded}
                  aria-controls={contentId}
                  disabled={filtering || editing}
                  title={filtering ? 'Filterergebnisse bleiben sichtbar' : editing ? 'Bearbeitung bleibt sichtbar' : expanded ? 'Einklappen' : 'Ausklappen'}
                  onClick={() => toggleLocation(cat.id)}
                >
                  <span className="inventory-desktop-label">{expanded ? <ChevronUp size={18} aria-hidden="true"/> : <ChevronDown size={18} aria-hidden="true"/>}</span>
                  <span className="inventory-mobile-label">{expanded ? <ChevronDown size={18} aria-hidden="true"/> : <ChevronRight size={18} aria-hidden="true"/>}</span>
                </button>
                {!virtual && (
                  <InventoryLocationActions name={cat.name}
                    onScan={() => { setScanLocationId(cat.id); onScan(); }}
                    onDelete={() => deleteCategory(cat)}/>
                )}
              </div>
            </div>
            <div id={contentId} className="inventory-location-content" hidden={!expanded}>
              {expanded && (
                <>
                  {!items.length ? (
                    <p className="muted">Noch keine Produkte.</p>
                  ) : (
                    <div className="stock-grid inventory-product-layout inventory-product-layout--responsive">
                      {items.map(x => {
                        const { packSize, packUnit } = normalizePackageMetadata(x);
                        const frozen = stockFreezerBox(placements, x.freezerBoxId);
                        const packageLabel = packSize === null
                          ? ''
                          : `${packSize.toLocaleString('de-DE', { useGrouping: false, maximumSignificantDigits: 17 })} ${packUnit}`;
                        if (isEditing(x.id)) {
                          return (
                            <div key={x.id} style={{ gridColumn: '1 / -1' }}>
                              {onMoveStockToFreezer
                                ? <NormalizedProductEditForm fields={fields} product={normalizedStockEdit ?? x}
                                    onCancel={cancelEdit} onSave={f => saveStock(x.id, f)}/>
                                : <ProductEditForm fields={fields} product={x} freezerLayouts={freezerLayouts} connection={consumptionConnection}
                                    onCancel={cancelEdit} onSave={(f, change) => saveStock(x.id, f, change)}/>}
                            </div>
                          );
                        }

                        return (
                          <div className="stock-card inventory-product" key={x.id}>
                            <div className="inventory-product-details">
                              <b className="sc-name">{x.name}</b>
                              {frozen ? <small className="muted">{frozen.layout.name} · Ebene {frozen.compartment.level + 1} · {frozen.compartment.name}</small>
                                : virtual && <small className="muted">{x.location}</small>}
                              {(x.unit || packageLabel) && <small className={`muted${x.unit === 'Packungen' && !packageLabel ? ' inventory-default-unit' : ''}`}>{[x.unit, packageLabel].filter(Boolean).join(' · ')}</small>}

                              <InventoryProductStatus product={x}/>
                            </div>

                            <div className="inventory-product-quantities">
                              <div className="sc-row inventory-quantity-closed">
                                <span className="inventory-quantity-value" title="Geschlossen"><b>{x.closed}</b><Package className="inventory-quantity-icon" size={17} aria-hidden="true"/><span className="inventory-quantity-label">geschlossen</span></span>
                                <button
                                  type="button"
                                  title="Geschlossene Packung verbrauchen"
                                  aria-label={`Geschlossene Packung verbrauchen: ${x.name}`}
                                  disabled={x.closed <= 0}
                                  onClick={() => consumeStock(x.id, 'closed')}
                                >
                                  <Minus size={16} aria-hidden="true"/>
                                </button>
                              </div>

                              <div className="sc-row inventory-quantity-opened">
                                <span className="inventory-quantity-value" title="Geöffnet"><b>{x.opened}</b><PackageOpen className="inventory-quantity-icon" size={17} aria-hidden="true"/><span className="inventory-quantity-label">geöffnet</span></span>
                                <button
                                  type="button"
                                  title="Geöffnete Packung verbrauchen"
                                  aria-label={`Geöffnete Packung verbrauchen: ${x.name}`}
                                  disabled={x.opened <= 0}
                                  onClick={() => consumeStock(x.id, 'opened')}
                                >
                                  <Minus size={16} aria-hidden="true"/>
                                </button>
                              </div>
                            </div>

                            <InventoryProductActions
                              name={x.name}
                              onEdit={() => startEdit(x.id)}
                              onDelete={() => deleteStock(x)}
                            />
                            {canMoveToFreezer && <StockFreezerTransfer product={x} layouts={placements} onAssign={onMoveStockToFreezer}/>}
                            {consumptionConnection && <ConnectedConsumptionRule key={`${x.id}:${x.unit}`}
                              {...consumptionConnection} product={x} restockListed={isRestockListed?.(x)} onAddRestock={onAddRestock}/>}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          </section>
        );
      })}
    </div>
    </>
  );

  const desktopStock = desktop && !desktopKitchen;
  const stockHeading = (
    <h2><span className="inventory-desktop-label">Das ist zu Hause ({stockCount})</span><span className="inventory-mobile-label">{stockCount} {stockCount === 1 ? 'Produkt' : 'Produkte'}</span></h2>
  );
  const addLocation = (
    <button type="button" className="secondary inventory-add-location" aria-label="Lagerort hinzufügen" title="Lagerort hinzufügen" onClick={addCategory}>
      <Plus className="inventory-desktop-label" size={15} aria-hidden="true"/>
      <FolderPlus className="inventory-mobile-label" size={19} aria-hidden="true"/>
      <span className="inventory-desktop-label">Lagerort hinzufügen</span>
    </button>
  );
  const addPetLocation = !locations.some(location => normName(location.name) === normName('Haustiere')) && (
    <button type="button" className="secondary" onClick={() => addCategory('Haustiere')}>
      <Plus size={16} aria-hidden="true"/> Haustiere hinzufügen
    </button>
  );

  return (
    <>
      <div className="inventory-screen-header" data-view={stockView} data-desktop-kitchen={desktopKitchen}>
        <div className="page-title inventory-page-title">
          <h1>Vorrat</h1>
        </div>
        <div className="inventory-section-nav">{desktop && renderDesktopViewControl ? renderDesktopViewControl(
          desktopKitchen ? 'kitchen' : stockView, selectDesktopView) : viewControl}
          {desktopKitchen && <div className="kitchen-top-filters">{inventoryFilters}</div>}
        </div>
      </div>

      {stockView === 'stock' && (
        <div className="inventory-workspace" data-desktop-kitchen={desktopKitchen}>
          {desktopStock && <div className="inventory-stock-heading">{stockHeading}</div>}
          <div className="inventory-stock-composition" data-action-column={desktopStock && !scanned}>
            <div className="inventory-stock-actions">
              <section className="card inventory-entry" aria-label="Produkt hinzufügen">
                {desktopStock && <h2 className="inventory-entry-title">Produkt hinzufügen</h2>}
                <div className="inventory-entry-actions">
                  <button
                    type="button"
                    className="primary"
                    aria-label="Barcode scannen"
                    onClick={onScan}
                  >
                    <ScanLine size={18} aria-hidden="true"/> <span className="inventory-desktop-label">Barcode scannen</span><span className="inventory-mobile-label" aria-hidden="true">Scannen</span>
                  </button>

                  <button
                    type="button"
                    className="secondary"
                    aria-label="Manuell hinzufügen"
                    onClick={() => {
                      setStockForm(previous => ({ ...previous, locationId: effectiveLocationId(previous.locationId, locations) }));
                      setShowStockForm(true);
                    }}
                  >
                    <Plus size={18} aria-hidden="true"/> <span className="inventory-desktop-label">Manuell hinzufügen</span><span className="inventory-mobile-label" aria-hidden="true">Hinzufügen</span>
                  </button>

                </div>

                {scanned && <ScannedStockReview key={scanned.ean} scanned={scanned} effectiveScanLocationId={effectiveScanLocationId} setScanLocationId={setScanLocationId}
                  locations={locations} scanQty={scanQty} setScanQty={setScanQty} setScanned={setScanned}
                  saveScanned={saveScanned} connection={consumptionConnection}/>}
              </section>
              {desktopStock && addLocation}
              {desktopStock && addPetLocation}
            </div>

            {showStockForm && (
              <form className="form-card card inventory-manual-form" aria-label="Produkt manuell hinzufügen" onSubmit={submitStock}>
                <h2><Plus size={18}/> Produkt manuell hinzufügen</h2>

                <div className="form-grid">
                  <label>
                    Produkt
                    <input
                      required
                      placeholder="z. B. Basmatireis"
                      value={stockForm.name}
                      onChange={e =>
                        setStockForm({ ...stockForm, name: e.target.value })
                      }
                    />
                  </label>

                  <StockPlacementFields locations={locations} layouts={placements}
                    selected={effectiveLocationId(stockForm.locationId, locations)} boxId={stockForm.freezerBoxId}
                    onSelect={locationId => setStockForm(previous => ({ ...previous, locationId, freezerBoxId: '' }))}
                    onBox={freezerBoxId => setStockForm(previous => ({ ...previous, freezerBoxId }))}/>

                  <label>
                    Geschlossene Packungen
                    <input
                      type="number"
                      min="0"
                      value={stockForm.closed}
                      onChange={e =>
                        setStockForm({ ...stockForm, closed: e.target.value })
                      }
                    />
                  </label>

                  <label>
                    Geöffnete Packungen
                    <input
                      type="number"
                      min="0"
                      value={stockForm.opened}
                      onChange={e =>
                        setStockForm({ ...stockForm, opened: e.target.value })
                      }
                    />
                  </label>

                  <label>
                    Einheit
                    <select
                      value={stockForm.unit}
                      onChange={e =>
                        setStockForm({ ...stockForm, unit: e.target.value })
                      }
                    >
                      {STOCK_UNITS.map(u => <option key={u}>{u}</option>)}
                    </select>
                  </label>

                  <StockPackageFields
                    values={stockForm}
                    onChange={setStockForm}
                  />

                  <label>
                    MHD (optional)
                    <input
                      type="date"
                      value={stockForm.expiry}
                      onChange={e =>
                        setStockForm({ ...stockForm, expiry: e.target.value })
                      }
                    />
                  </label>

                  <label>
                    Mindestbestand (0 = aus)
                    <input
                      type="number"
                      min="0"
                      value={stockForm.min}
                      onChange={e =>
                        setStockForm({ ...stockForm, min: e.target.value })
                      }
                    />
                  </label>
                </div>

                {stockForm.ean && (
                  <small className="muted">Barcode: {stockForm.ean}</small>
                )}

                {consumptionConnection && !onMoveStockToFreezer && <ConsumptionRuleFields unit={stockForm.unit} startDate={today()}
                  draft={stockForm.consumptionDraft ?? null} available={consumptionConnection.available && globalThis.navigator?.onLine !== false}
                  onChange={draft => { setStockForm(previous => ({ ...previous, consumptionDraft: draft })); setConsumptionError(''); }}/>}
                {consumptionError && <p role="alert" className="inventory-consumption-error">{consumptionError}</p>}
                <div className="inventory-manual-actions">
                  <button className="primary">
                    <Plus size={16}/> Im Bestand speichern
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setShowStockForm(false)}
                  >
                    <X size={16}/> Schließen
                  </button>
                </div>
              </form>
            )}

            <div className="inventory-stock-main">
              <div className="inventory-list-toolbar">
                {!desktopStock && <div className="inventory-list-heading">
                  {stockHeading}
                  {addLocation}
                </div>}
                {!desktopStock && addPetLocation}
                {!desktopKitchen && inventoryFilters}
                {(!desktop || !renderDesktopViewControl) && <div className="inventory-view-switch" role="group" aria-label="Produktansicht">

                  <button type="button" className="secondary" aria-label="Meine Küche" title="Meine Küche" aria-pressed={productView === 'kitchen'} onClick={() => setProductView(previous => previous === 'kitchen' ? 'products' : 'kitchen')}>
                    <House size={18} aria-hidden="true"/> <span className="inventory-desktop-label">Meine Küche</span>
                  </button>
                </div>}
              </div>

              {consumptionConnection?.available && snapshot.error && (
                <div className="inventory-consumption-error" role="status">
                  Verbrauchsregeln nicht aktuell. <button type="button" className="secondary" onClick={snapshot.retry}>Neu laden</button>
                </div>
              )}

              <KitchenLayoutView active={kitchenActive} desktop={desktopKitchen}
                layout={kitchenDraft ?? kitchenLayout} isPreview={!kitchenDraft && !kitchenLayout}
                onApplyLayout={onSaveKitchenLayout ?? (next => { setKitchenDraft(next); return true; })}
                temporary={Boolean(kitchenDraft)} persistent={Boolean(onSaveKitchenLayout)}
                groups={stockGroups} search={search} selectedLocationId={selectedLocation === 'all' ? null : selectedLocation.slice('location:'.length)}
                onSelectLocation={id => setLocationFilter(id === null ? 'all' : `location:${id}`)}>
                {inventoryResults}
              </KitchenLayoutView>
            </div>
          </div>
        </div>
      )}

      {stockView === 'log' && (
        <ActivityView
          entries={stockLog}
          searchControl={searchBox('Produkt suchen…')}
          empty="Noch keine Bewegungen. Jedes Hinzufügen oder Verbrauchen wird hier automatisch protokolliert."
        />
      )}
    </>
  );
}
