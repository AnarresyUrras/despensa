import { alphabetical } from '../../utils/alphabetical.js';
import { pantryBarcodeLocations } from './normalizedBarcodeStock.js';
import { ExistingStockForm } from './ExistingStockForm.jsx';
import { useAppLocale } from '../../i18n/appLocale.js';
import { inventoryValidationText, InventoryLocale, inventoryQuantity, useInventoryLocale, localizeConstraint, clearConstraint } from './inventoryLocale.js';
import { stockFields } from './formFields.js';
import { NormalizedConsumptionRuleForm } from './NormalizedConsumptionRuleForm.jsx';
import { NormalizedProductEditForm } from './NormalizedProductEditForm.jsx';
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { StockPlacementFields } from './StockPlacementFields.jsx';
import { StockPantryTransfer } from './StockPantryTransfer.jsx';
import { StockFreezerTransfer } from './StockFreezerTransfer.jsx';
import { STOCK_FREEZER_OPTION, stockFreezerBox } from '../../domain/stockFreezerPlacement.js';
import { effectiveLocationId } from '../../domain/legacyLocationSelection.js';
import { ScanLine, Plus, X, Minus, Archive, ChevronDown, ChevronUp, ChevronRight, FolderPlus, SlidersHorizontal, Package, PackageOpen, House, Search } from 'lucide-react';
import { locationDisplayName, stockUnitLabel } from './inventoryDefaults.js';
import { withKitchenLocationNames } from '../../domain/kitchenLocationPresentation.js';
import { STOCK_UNITS } from '../../constants/units.js';
import { normName } from '../../utils/names.js';
import { StockPackageFields } from './StockPackageFields.jsx';
import { normalizePackageMetadata } from './stockPackageRules.js';
import { ActivityView } from '../activity/ActivityView.jsx';
import { canRenamePantryLocation } from '../../domain/pantryLocationRename.js';
import { LocationRenameForm } from './LocationRenameForm.jsx';
import { InventoryLocationActions } from './InventoryLocationActions.jsx';
import { InventoryProductActions } from './InventoryProductActions.jsx';
import { InventoryProductStatus } from './InventoryProductStatus.jsx';
import { filterInventoryGroups, filterCabinetProducts } from './inventoryPresentation.js';
import { KitchenLayoutView } from './KitchenLayoutView.jsx';
import { ConnectedConsumptionRule } from './ConnectedConsumptionRule.jsx';
import { useHouseholdConsumptionRules } from './useHouseholdConsumptionRules.js';
import { ConsumptionRuleFields } from './ConsumptionRuleEditor.jsx';
import { ProductEditForm } from './ProductEditForm.jsx';
import { ScannedStockReview } from './ScannedStockReview.jsx';
import { buildProductConsumptionChange } from '../../domain/inventory/productConsumptionChange.js';
import { today } from '../../utils/dates.js';
import { CatalogProductDialog } from '../catalog/CatalogProductDialog.jsx';
import './inventory.css';

const desktopQuery = '(min-width: 768px)';
const isDesktop = () => globalThis.matchMedia?.(desktopQuery).matches ?? false;
function subscribeDesktop(notify) {
  const query = globalThis.matchMedia?.(desktopQuery);
  query?.addEventListener?.('change', notify);
  return () => query?.removeEventListener?.('change', notify);
}
const mobileSnapshot = () => false;

export function InventoryView({ t: translator, formats: formatters, ...props }) {
  const { t, formats } = useAppLocale(translator, formatters);
  return <InventoryLocale.Provider value={{ t, formats }}><InventoryContents {...props}/></InventoryLocale.Provider>;
}

function InventoryContents({
  stockView, viewControl, renderDesktopViewControl, setStockView, onScan, showStockForm, setShowStockForm,
  initialProductView = 'products', onManualFormOpened,
  effectiveScanLocationId, setScanLocationId, locations, freezerLayouts = [], scanned, saveScanned, scanQty, setScanQty, setScanned,
  stockForm, setStockForm, addStock, existingPantryStock, stockCount, search = '', searchBox, addCategory,
  stockGroups, deleteCategory, renameLocation, isEditing, fields, cancelEdit, saveStock, normalizedStockEdit, normalizedFreezerLayouts = [], onMoveStockToFreezer, pantryTransfer,
  consumeStock, startEdit, deleteStock, stockLog, kitchenLayout, onSaveKitchenLayout, autoKitchenLocations, consumptionConnection: rawConsumptionConnection, isRestockListed, onAddRestock, productDetail
}) {
  const { t, formats } = useInventoryLocale();
  const quantity = value => inventoryQuantity(formats, value);
  const [kitchenDraft, setKitchenDraft] = useState(null);
  const [selectedProductDetail, setSelectedProductDetail] = useState(null);
  const productDetailTrigger = useRef(null);
  const detailProducts = new Map((productDetail?.products ?? []).map(product => [product.id, product]));
  const currentKitchen = kitchenDraft ?? kitchenLayout;
  const baseLocations = locations.map(location => ({
    ...location, name: locationDisplayName(stockGroups.find(group => group.cat.id === location.id)?.cat ?? location, t)
  }));
  const displayLocations = withKitchenLocationNames(baseLocations, currentKitchen);
  const displayNames = new Map(displayLocations.map(location => [location.id, location.displayName ?? location.name]));
  const groupName = ({ cat, virtual }) => {
    if (virtual && cat.id === '_other') return t('inventory.location.other');
    if (virtual && cat.id === STOCK_FREEZER_OPTION) return t('inventory.location.frozenStock');
    return displayNames.get(cat.id) ?? locationDisplayName(cat, t);
  };
  const displayGroups = alphabetical(stockGroups, formats.locale, groupName, group => group.cat.id).map(group => ({ ...group, cat: { ...group.cat,
    name: groupName(group), canonicalName: locationDisplayName(group.cat, t) } }));
  const editFields = fields ?? stockFields(baseLocations, t);
  const [existingDraft, setExistingDraft] = useState(null);
  const entryInput = useRef(null);
  const [entryFocusRequest, setEntryFocusRequest] = useState(0);
  useEffect(() => {
    if (entryFocusRequest) entryInput.current?.focus();
  }, [entryFocusRequest]);
  const entryUnified = Boolean(existingPantryStock && !onManualFormOpened);
  const entryQuery = String(stockForm?.name ?? '').trim();
  const entryCatalog = existingPantryStock?.catalogProducts ?? existingPantryStock?.products ?? [];
  const entryMatches = entryUnified && showStockForm && entryQuery
    ? filterCabinetProducts(entryCatalog, entryQuery, () => false, formats.locale).items
    : [];
  const exactNameKey = value => String(value ?? '').normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
  const isExactEntry = product => exactNameKey(product.name) === exactNameKey(entryQuery) || product.ean === entryQuery;
  const barcodeMatches = entryUnified && showStockForm && entryQuery
    ? entryCatalog.filter(product => product.ean?.includes(entryQuery) || isExactEntry(product)) : [];
  const entryCandidates = alphabetical(new Map([...entryMatches, ...barcodeMatches].map(product => [product.id, product])).values(), formats.locale)
    .sort((a, b) => Number(isExactEntry(b)) - Number(isExactEntry(a)));
  const exactEntryMatch = entryCandidates.some(isExactEntry);
  const [renameDraft, setRenameDraft] = useState(null);
  const [expandedLocations, setExpandedLocations] = useState([]);
  const placements = onMoveStockToFreezer ? normalizedFreezerLayouts : freezerLayouts;
  const canMoveToFreezer = Boolean(onMoveStockToFreezer && placements.some(layout => layout.compartments.length > 0));
  const [productView, setProductView] = useState(initialProductView);
  const desktop = useSyncExternalStore(subscribeDesktop, isDesktop, mobileSnapshot);
  const desktopKitchen = desktop && productView === 'kitchen' && stockView === 'stock';
  const kitchenActive = productView === 'kitchen';

  function selectDesktopView(view) {
    setProductView(view === 'kitchen' ? 'kitchen' : 'products');
    setStockView?.(view === 'kitchen' ? 'stock' : view);
  }
  const [locationFilter, setLocationFilter] = useState('all');
  const [cabinetView, setCabinetView] = useState({ locationId: null, query: '', expanded: [] });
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
    search, location: selectedLocation, status: statusFilter, isEditing, locale: formats.locale
  });

  function submitStock(event) {
    event.preventDefault();
    if (exactEntryMatch) return;
    let change;
    try {
      change = buildProductConsumptionChange({ draft: stockForm.consumptionDraft, unit: stockForm.unit, available: Boolean(consumptionConnection?.available && globalThis.navigator?.onLine !== false) });
    } catch (error) {
      setConsumptionError(inventoryValidationText(error, t));
      return;
    }
    setConsumptionError('');
    addStock(event, change);
  }

  function scanFromEntry() {
    onScan(kitchenActive && selectedLocation !== 'all' ? selectedLocation.slice('location:'.length) : undefined);
  }

  function openProductEntry(locationId, focus = false) {
    const destination = locations.some(location => location.id === locationId) ? locationId : null;
    setStockForm(previous => ({ ...previous,
      locationId: destination ?? effectiveLocationId(previous.locationId, locations),
      ...(destination ? { freezerBoxId: '' } : {})
    }));
    setExistingDraft(null);
    setShowStockForm(true);
    onManualFormOpened?.();
    if (focus) setEntryFocusRequest(previous => previous + 1);
  }

  function editExistingPlacement(stockId, locationId, preserveDraft = false) {
    if (!stockGroups.some(group => group.cat.id === locationId && group.items.some(item => item.id === stockId))) return;
    if (!preserveDraft) setExistingDraft(null);
    setShowStockForm(false);
    setLocationFilter(`location:${locationId}`);
    setCabinetView({ locationId, query: '', expanded: [stockId] });
    setExpandedLocations(previous => previous.includes(locationId) ? previous : [...previous, locationId]);
    startEdit(stockId);
  }

  function chooseManualLocation(locationId) {
    // Only explicit furniture selection changes an open manual draft.
    // Filter resets, layout edits and other inventory entry flows stay independent.
    if (locationId === STOCK_FREEZER_OPTION || locations.filter(location => location.id === locationId).length !== 1) return;
    if (showStockForm) setStockForm(previous => ({ ...previous, locationId, freezerBoxId: '' }));
    else if (existingDraft && existingPantryStock.locations.some(location => location.id === locationId)) {
      setExistingDraft(previous => ({ ...previous, locationId }));
    }
  }

  function selectKitchenLocation(id) {
    setCabinetView(previous => previous.locationId === id ? previous : { locationId: id, query: '', expanded: [] });
    setLocationFilter(id === null ? 'all' : `location:${id}`);
  }

  function changeCabinetSearch(id, query) {
    setCabinetView(previous => ({ locationId: id, query, expanded: previous.locationId === id ? previous.expanded : [] }));
  }

  function toggleCabinetProduct(locationId, stockId) {
    setCabinetView(previous => {
      const current = previous.locationId === locationId ? previous : { locationId, query: '', expanded: [] };
      return { ...current, expanded: current.expanded.includes(stockId) ? current.expanded.filter(id => id !== stockId) : [...current.expanded, stockId] };
    });
  }

  function toggleLocation(id) {
    setExpandedLocations(previous => previous.includes(id)
      ? previous.filter(locationId => locationId !== id)
      : [...previous, id]);
  }

  const inventoryFilters = (
    <div className="inventory-search-filters">
      {searchBox(t('inventory.search.product'))}
      <button ref={filterTriggerRef} type="button" className="secondary inventory-filter-toggle"
        aria-label={activeFilterCount ? t('inventory.filter.active', { count: quantity(activeFilterCount) }) : t('inventory.filter.label')}
        aria-expanded={filtersOpen} aria-controls={filterPanelId}
        data-active={activeFilterCount > 0}
        onClick={() => setFiltersOpen(previous => !previous)}>
        <SlidersHorizontal size={19} aria-hidden="true"/>
        {activeFilterCount > 0 && <span className="inventory-filter-count" aria-hidden="true">{quantity(activeFilterCount)}</span>}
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
            <span className="inventory-filter-label">{t('inventory.filter.byLocation')}</span>
            <select value={selectedLocation} onChange={event => setLocationFilter(event.target.value)}>
              <option value="all">{t('inventory.filter.allLocations')}</option>
              {alphabetical(stockGroups, formats.locale, groupName, group => group.cat.id).map(group => (
                <option key={group.cat.id} value={`location:${group.cat.id}`}>{groupName(group)}</option>
              ))}
            </select>
          </label>
          <label>
            <span className="inventory-filter-label">{t('inventory.filter.status')}</span>
            <select value={statusFilter} onChange={event => setStatusFilter(event.target.value)}>
              <option value="all">{t('inventory.filter.allProducts')}</option>
              <option value="opened">{t('inventory.filter.opened')}</option>
              <option value="low">{t('inventory.filter.low')}</option>
              <option value="expiry">{t('inventory.filter.expiry')}</option>
            </select>
          </label>
        </div>
        {(selectedLocation !== 'all' || statusFilter !== 'all') && (
          <button type="button" className="secondary inventory-reset-filters" onClick={() => {
            setLocationFilter('all');
            setStatusFilter('all');
          }}>{t('inventory.filter.reset')}</button>
        )}
      </div>
      {filtering && (
        <p className="muted inventory-match-count" role="status">{t('inventory.filter.matches', { matches: quantity(matchCount), total: quantity(stockCount) })}</p>
      )}
    </div>
  );

  const inventoryResults = (
    <>
      {filtering && matchCount === 0 && !visibleGroups.some(group => group.items.length === 0) && (
        <p role="status" className="card inventory-no-matches">{t('inventory.filter.empty')}</p>
      )}

      {filtering && visibleGroups.some(group => group.items.length > group.matchCount) && (
        <p className="muted inventory-match-count">{t('inventory.filter.editPreserved')}</p>
      )}

      <div className="inventory-locations-grid">
      {alphabetical(visibleGroups, formats.locale, groupName, group => group.cat.id).map(({ cat, items, virtual }) => {
        const editing = items.some(item => isEditing(item.id));
        const compactCabinet = kitchenActive && selectedLocation === `location:${cat.id}`;
        const canAddToCabinet = entryUnified && compactCabinet && !virtual &&
          existingPantryStock.locations.some(location => location.id === cat.id) &&
          currentKitchen?.walls.some(wall => wall.furniture.some(item => item.locationId === cat.id));
        const cabinetQuery = compactCabinet && cabinetView.locationId === cat.id ? cabinetView.query : '';
        const cabinetResults = compactCabinet ? filterCabinetProducts(items, cabinetQuery, isEditing, formats.locale) : { items, matchCount: items.length };
        const expanded = filtering || editing || expandedLocations.includes(cat.id);
        const contentId = `inventory-location-${encodeURIComponent(cat.id)}`;
        const name = groupName({ cat, virtual });

        return (
          <section key={cat.id} className={`inventory-location card${expanded ? ' inventory-location--expanded' : ''}`} aria-labelledby={`${contentId}-heading`}>
            <div className="inventory-location-header">
              <Archive className="inventory-location-icon" size={20} aria-hidden="true"/>
              <div className="inventory-location-title">
                <h3 id={`${contentId}-heading`}>{name}</h3>
                <small className="muted">{t('inventory.stock.productCount', { count: items.length, formattedCount: quantity(items.length) })}</small>
              </div>
              <div className="inventory-location-actions">
                <button
                  type="button"
                  className="secondary inventory-location-action inventory-location-toggle"
                  aria-label={t('inventory.location.disclosure', { name })}
                  aria-expanded={expanded}
                  aria-controls={contentId}
                  disabled={filtering || editing}
                  title={t(filtering ? 'inventory.location.filterVisible' : editing ? 'inventory.location.editVisible' : expanded ? 'inventory.location.collapse' : 'inventory.location.expand')}
                  onClick={() => toggleLocation(cat.id)}
                >
                  <span className="inventory-desktop-label">{expanded ? <ChevronUp size={18} aria-hidden="true"/> : <ChevronDown size={18} aria-hidden="true"/>}</span>
                  <span className="inventory-mobile-label">{expanded ? <ChevronDown size={18} aria-hidden="true"/> : <ChevronRight size={18} aria-hidden="true"/>}</span>
                </button>
                {!virtual && (
                  <InventoryLocationActions name={name}
                    onAdd={canAddToCabinet ? () => openProductEntry(cat.id, true) : undefined}
                    onScan={() => { setScanLocationId(cat.id); onScan(cat.id); }}
                    onDelete={() => deleteCategory(cat)}
                    onRename={renameLocation && canRenamePantryLocation(cat)
                      ? () => setRenameDraft({ id: cat.id, name: cat.name, displayName: locationDisplayName(cat, t), qualifiedName: name }) : undefined}
                    renameDisabled={Boolean(renameDraft)}/>
                )}
              </div>
            </div>
            <div id={contentId} className="inventory-location-content" hidden={!expanded}>
              {expanded && (
                <>
                  {compactCabinet && <div className="kitchen-cabinet-search">
                    <label className="kitchen-cabinet-search-field">
                      <Search size={18} aria-hidden="true"/>
                      <input type="search" value={cabinetQuery} aria-label={t('inventory.kitchen.searchCabinet')}
                        placeholder={t('inventory.kitchen.searchCabinet')} onChange={event => changeCabinetSearch(cat.id, event.target.value)}/>
                    </label>
                    {cabinetQuery.trim() && <p className="muted" role="status">{t('inventory.filter.matches', { matches: quantity(cabinetResults.matchCount), total: quantity(items.length) })}</p>}
                  </div>}
                  {!items.length ? (
                    <p className="muted">{t('inventory.stock.empty')}</p>
                  ) : !cabinetResults.items.length ? (
                    <p className="muted" role="status">{t('inventory.filter.empty')}</p>
                  ) : (
                    <div className={`stock-grid inventory-product-layout${compactCabinet ? ' inventory-product-layout--compact-cabinet' : ' inventory-product-layout--responsive'}`}>
                      {cabinetResults.items.map(x => {
                        const detailProduct = detailProducts.get(x.productId);
                        const { packSize, packUnit } = normalizePackageMetadata(x);
                        const frozen = stockFreezerBox(placements, x.freezerBoxId);
                        const packageLabel = packSize === null
                          ? ''
                          : `${quantity(packSize)} ${packUnit}`;
                        if (isEditing(x.id)) {
                          return (
                            <div key={x.id} style={{ gridColumn: '1 / -1' }}>
                              {onMoveStockToFreezer
                                ? <>
                                  <NormalizedProductEditForm fields={editFields} product={normalizedStockEdit ?? x}
                                    onCancel={cancelEdit} onSave={f => saveStock(x.id, f)}/>
                                  {consumptionConnection && x.stockUnit && <NormalizedConsumptionRuleForm product={x} connection={consumptionConnection}/>}
                                </>
                                : <ProductEditForm fields={editFields} product={x} freezerLayouts={freezerLayouts} kitchenLayout={currentKitchen} connection={consumptionConnection}
                                    onCancel={cancelEdit} onSave={(f, change) => saveStock(x.id, f, change)}/>}
                            </div>
                          );
                        }

                        const card = (
                          <div className="stock-card inventory-product" data-notification-stock={compactCabinet ? undefined : encodeURIComponent(x.id)} key={x.id}>
                            <div className="inventory-product-details">
                              {detailProduct ? <button type="button" className="inventory-product-name"
                                aria-label={t('catalog.detail.label', { name: x.name })} aria-haspopup="dialog"
                                onClick={event => {
                                  productDetailTrigger.current = event.currentTarget;
                                  setSelectedProductDetail({ id: detailProduct.id, name: detailProduct.name });
                                }}>{compactCabinet ? t('inventory.kitchen.openProductDetail') : <b className="sc-name">{x.name}</b>}</button> : !compactCabinet && <b className="sc-name">{x.name}</b>}
                              {frozen ? <small className="muted">{t('inventory.stock.freezerPosition', { layout: frozen.layout.name, level: quantity(frozen.compartment.level + 1), compartment: frozen.compartment.name })}</small>
                                : virtual && <small className="muted">{x.location}</small>}
                              {(x.unit || packageLabel) && <small className={`muted${x.unit === 'Packungen' && !packageLabel ? ' inventory-default-unit' : ''}`}>{[x.unit, packageLabel].filter(Boolean).join(' · ')}</small>}

                              <InventoryProductStatus product={x}/>
                            </div>

                            <div className="inventory-product-quantities">
                              <div className="sc-row inventory-quantity-closed">
                                <span className="inventory-quantity-value" title={t('inventory.quantity.closed')}><b>{quantity(x.closed)}</b><Package className="inventory-quantity-icon" size={17} aria-hidden="true"/><span className="inventory-quantity-label">{t('inventory.quantity.closedText')}</span></span>
                                <button
                                  type="button"
                                  title={t('inventory.quantity.consumeClosed')}
                                  aria-label={t('inventory.quantity.consumeNamedClosed', { name: x.name })}
                                  disabled={x.closed <= 0}
                                  onClick={() => consumeStock(x.id, 'closed')}
                                >
                                  <Minus size={16} aria-hidden="true"/>
                                </button>
                              </div>

                              <div className="sc-row inventory-quantity-opened">
                                <span className="inventory-quantity-value" title={t('inventory.quantity.opened')}><b>{quantity(x.opened)}</b><PackageOpen className="inventory-quantity-icon" size={17} aria-hidden="true"/><span className="inventory-quantity-label">{t('inventory.quantity.openedText')}</span></span>
                                <button
                                  type="button"
                                  title={t('inventory.quantity.consumeOpened')}
                                  aria-label={t('inventory.quantity.consumeNamedOpened', { name: x.name })}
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
                              onDelete={() => deleteStock(x, snapshot.confirmed && snapshot.rules.has(x.id))}
                            />
                            {pantryTransfer && pantryTransfer.observe(x.id)?.locations.length > 0 &&
                              <StockPantryTransfer product={x} locations={baseLocations} kitchenLayout={currentKitchen}
                                observe={pantryTransfer.observe} onMove={pantryTransfer.move}/>}
                            {canMoveToFreezer && <StockFreezerTransfer product={x} layouts={placements} onAssign={onMoveStockToFreezer}/>}
                            {consumptionConnection && <ConnectedConsumptionRule key={`${x.id}:${x.unit}`}
                              {...consumptionConnection} product={x} restockListed={isRestockListed?.(x)} onAddRestock={onAddRestock}/>}
                          </div>
                        );
                        if (!compactCabinet) return card;
                        const itemExpanded = cabinetView.locationId === cat.id && cabinetView.expanded.includes(x.id);
                        const itemPanelId = `kitchen-stock-${encodeURIComponent(x.id)}`;
                        const countsId = itemPanelId + '-counts';
                        return <div className="kitchen-stock-item" key={x.id} data-notification-stock={encodeURIComponent(x.id)}>
                          <button type="button" className="kitchen-stock-toggle" aria-expanded={itemExpanded} aria-controls={itemPanelId}
                            aria-label={t('inventory.kitchen.productDisclosure', { name: x.name })}
                            aria-describedby={!itemExpanded ? countsId : undefined} onClick={() => toggleCabinetProduct(cat.id, x.id)}>
                            <b className="sc-name">{x.name}</b>
                            {!itemExpanded && <span className="kitchen-stock-counts" id={countsId}>
                              <span className="kitchen-stock-count kitchen-stock-count--closed" title={t('inventory.quantity.closed')}>
                                <Package size={17} aria-hidden="true"/><span>{quantity(x.closed)}</span>
                                <span className="kitchen-stock-count-label">{t('inventory.quantity.closedText')}</span>
                              </span>
                              <span className="kitchen-stock-count kitchen-stock-count--opened" title={t('inventory.quantity.opened')}>
                                <PackageOpen size={17} aria-hidden="true"/><span>{quantity(x.opened)}</span>
                                <span className="kitchen-stock-count-label">{t('inventory.quantity.openedText')}</span>
                              </span>
                            </span>}
                            {itemExpanded ? <ChevronUp size={18} aria-hidden="true"/> : <ChevronDown size={18} aria-hidden="true"/>}
                          </button>
                          <div id={itemPanelId} className="kitchen-stock-content" hidden={!itemExpanded}>{card}</div>
                        </div>;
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
    <h2><span className="inventory-desktop-label">{t('inventory.stock.homeCount', { count: quantity(stockCount) })}</span><span className="inventory-mobile-label">{t('inventory.stock.productCount', { count: stockCount, formattedCount: quantity(stockCount) })}</span></h2>
  );
  const addLocation = (
    <button type="button" className="secondary inventory-add-location" aria-label={t('inventory.location.add')} title={t('inventory.location.add')} onClick={addCategory}>
      <Plus className="inventory-desktop-label" size={15} aria-hidden="true"/>
      <FolderPlus className="inventory-mobile-label" size={19} aria-hidden="true"/>
      <span className="inventory-desktop-label">{t('inventory.location.add')}</span>
    </button>
  );
  const addPetLocation = !locations.some(location => normName(location.name) === normName('Haustiere')) && (
    <button type="button" className="secondary" onClick={() => addCategory('Haustiere')}>
      <Plus size={16} aria-hidden="true"/> {t('inventory.location.addPets')}
    </button>
  );

  return (
    <>
      <div className="inventory-screen-header" data-view={stockView} data-desktop-kitchen={desktopKitchen}>
        <div className="page-title inventory-page-title">
          <h1>{t('inventory.title')}</h1>
        </div>
        <div className="inventory-section-nav">{desktop && renderDesktopViewControl ? renderDesktopViewControl(
          desktopKitchen ? 'kitchen' : stockView, selectDesktopView) : viewControl}
          {desktopKitchen && <div className="kitchen-top-filters">{inventoryFilters}</div>}
          {desktopKitchen && entryUnified && <button type="button" className="primary inventory-kitchen-scan" onClick={scanFromEntry}
            aria-label={t('inventory.scan.title')}><ScanLine size={18} aria-hidden="true"/> {t('inventory.scan.title')}</button>}
        </div>
      </div>

      {stockView === 'stock' && (
        <div className="inventory-workspace" data-desktop-kitchen={desktopKitchen}>
          {desktopStock && <div className="inventory-stock-heading">{stockHeading}</div>}
          <div className="inventory-stock-composition" data-action-column={desktopStock && !scanned}>
            <div className="inventory-stock-actions">
              <section className="card inventory-entry" tabIndex={-1} data-onboarding-stock-entry aria-label={t('inventory.entry.title')}>
                {desktopStock && <h2 className="inventory-entry-title">{t('inventory.entry.title')}</h2>}
                <div className="inventory-entry-actions">
                  <button
                    type="button"
                    className="primary"
                    aria-label={t('inventory.scan.title')}
                    onClick={scanFromEntry}
                  >
                    <ScanLine size={18} aria-hidden="true"/> <span className="inventory-desktop-label">{t('inventory.scan.title')}</span><span className="inventory-mobile-label" aria-hidden="true">{t('inventory.scan.compact')}</span>
                  </button>

                  <button
                    type="button"
                    className="secondary"
                    aria-label={t(entryUnified ? 'inventory.entry.title' : 'inventory.entry.manualButton')}
                    onClick={() => openProductEntry(entryUnified && kitchenActive && selectedLocation !== 'all' ? selectedLocation.slice('location:'.length) : undefined)}
                  >
                    <Plus size={18} aria-hidden="true"/> <span className="inventory-desktop-label">{t(entryUnified ? 'inventory.entry.title' : 'inventory.entry.manualButton')}</span><span className="inventory-mobile-label" aria-hidden="true">{t('inventory.entry.compact')}</span>
                  </button>


                </div>

                {scanned && <ScannedStockReview key={scanned.ean} scanned={scanned} effectiveScanLocationId={effectiveScanLocationId} setScanLocationId={setScanLocationId}
                  locations={scanned.normalized ? pantryBarcodeLocations(displayLocations) : displayLocations} scanQty={scanQty} setScanQty={setScanQty} setScanned={setScanned}
                  saveScanned={saveScanned} connection={consumptionConnection} kitchenLayout={currentKitchen}/>}
              </section>
              {desktopStock && addLocation}
              {desktopStock && addPetLocation}
            </div>

            {existingDraft && !showStockForm && existingPantryStock && <ExistingStockForm {...existingPantryStock} initialProductId={existingDraft.productId} kitchenLayout={currentKitchen} locationId={existingDraft.locationId} onLocationChange={locationId => setExistingDraft(previous => ({ ...previous, locationId }))} onEditPlacement={editExistingPlacement} onEditProduct={productDetail?.renderProductEditor ? (product,trigger) => {
                productDetailTrigger.current=trigger;
                setSelectedProductDetail({id:product.id,name:product.name,edit:true});
              } : undefined} locations={displayLocations.filter(location => existingPantryStock.locations.some(item => item.id === location.id))}
              save={(payload, close) => existingPantryStock.save(payload, () => {
                setStockForm(previous => ({ ...previous, name: '', ean: '' }));
                close();
              })} close={() => setExistingDraft(null)}/>}

            {showStockForm && (
              <form className="form-card card inventory-manual-form" aria-label={t('inventory.entry.manualTitle')} onSubmit={submitStock} onInvalid={event => localizeConstraint(event, t)} onInput={clearConstraint}>
                <h2><Plus size={18}/> {t('inventory.entry.manualTitle')}</h2>

                <div className="form-grid">
                  <label>
                    {t('inventory.form.product')}
                    <input
                      required
                      ref={entryInput}
                      data-onboarding-product-name
                      placeholder={t('inventory.entry.productExample')}
                      value={stockForm.name}
                      onChange={e =>
                        setStockForm({ ...stockForm, name: e.target.value })
                      }
                    />
                  </label>
                  {entryUnified && entryCatalog.length > 0 && <div className="inventory-entry-matches">
                    <small className="muted">{t('inventory.entry.searchExisting')}</small>
                    {entryCandidates.slice(0, 12).map(product => <button key={product.id} type="button" className="secondary"
                      disabled={!existingPantryStock.products.some(item => item.id === product.id)}
                      onClick={() => {
                        setExistingDraft({ productId: product.id, locationId: stockForm.locationId });
                        setShowStockForm(false);
                      }}>{t('inventory.entry.useExisting', { name: product.name })}</button>)}
                    {entryCandidates.some(product => !product.stockUnit) && <small className="muted">{t('inventory.entry.catalogOnly')}</small>}
                    {entryCandidates.length > 12 && <small className="muted">{t('inventory.entry.refineSearch')}</small>}
                    {entryQuery && !entryCandidates.length && <small role="status">{t('inventory.entry.noMatch')}</small>}
                    {exactEntryMatch && <p role="status">{t('inventory.entry.exactMatch')}</p>}
                  </div>}

                  <StockPlacementFields locations={baseLocations} layouts={placements} kitchenLayout={currentKitchen}
                    selected={effectiveLocationId(stockForm.locationId, locations)} boxId={stockForm.freezerBoxId}
                    onSelect={locationId => setStockForm(previous => ({ ...previous, locationId, freezerBoxId: '' }))}
                    onBox={freezerBoxId => setStockForm(previous => ({ ...previous, freezerBoxId }))}/>

                  <label>
                    {t('inventory.form.closed')}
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
                    {t('inventory.form.opened')}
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
                    {t('inventory.form.unit')}
                    <select
                      value={stockForm.unit}
                      onChange={e =>
                        setStockForm({ ...stockForm, unit: e.target.value })
                      }
                    >
                      {STOCK_UNITS.map(u => <option key={u} value={u}>{stockUnitLabel(u, t)}</option>)}
                    </select>
                  </label>

                  <StockPackageFields
                    values={stockForm}
                    onChange={setStockForm}
                  />

                  <label>
                    {t('inventory.form.optionalExpiry')}
                    <input
                      type="date"
                      value={stockForm.expiry}
                      onChange={e =>
                        setStockForm({ ...stockForm, expiry: e.target.value })
                      }
                    />
                  </label>

                  <label>
                    {t('inventory.form.minimum')}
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
                  <small className="muted">{t('inventory.form.ean', { code: stockForm.ean })}</small>
                )}

                {consumptionConnection && !onMoveStockToFreezer && <ConsumptionRuleFields unit={stockForm.unit} startDate={today()}
                  draft={stockForm.consumptionDraft ?? null} available={consumptionConnection.available && globalThis.navigator?.onLine !== false}
                  onChange={draft => { setStockForm(previous => ({ ...previous, consumptionDraft: draft })); setConsumptionError(''); }}/>}
                {consumptionError && <p role="alert" className="inventory-consumption-error">{consumptionError}</p>}
                <div className="inventory-manual-actions">
                  <button className="primary" disabled={exactEntryMatch}>
                    <Plus size={16}/> {t(entryUnified && entryCatalog.length ? 'inventory.entry.createNew' : 'inventory.entry.save')}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setShowStockForm(false)}
                  >
                    <X size={16}/> {t('inventory.entry.close')}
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
                {(!desktop || !renderDesktopViewControl) && <div className="inventory-view-switch" role="group" aria-label={t('inventory.stock.view')}>

                  <button type="button" className="secondary" aria-label={t('inventory.kitchen.title')} title={t('inventory.kitchen.title')} aria-pressed={productView === 'kitchen'} onClick={() => setProductView(previous => previous === 'kitchen' ? 'products' : 'kitchen')}>
                    <House size={18} aria-hidden="true"/> <span className="inventory-desktop-label">{t('inventory.kitchen.title')}</span>
                  </button>
                </div>}
              </div>

              {consumptionConnection?.available && snapshot.error && (
                <div className="inventory-consumption-error" role="status">
                  {t('inventory.consumption.stale')} <button type="button" className="secondary" onClick={snapshot.retry}>{t('inventory.consumption.reload')}</button>
                </div>
              )}

              {renameDraft && <LocationRenameForm key={renameDraft.id} draft={renameDraft} locations={locations}
                legacy={!onMoveStockToFreezer} onSave={renameLocation}
                onClose={() => setRenameDraft(null)}/>}
              <KitchenLayoutView autoLocations={autoKitchenLocations} active={kitchenActive} desktop={desktopKitchen}
                layout={currentKitchen} isPreview={!kitchenDraft && !kitchenLayout}
                onCreateLocation={addCategory}
                onApplyLayout={onSaveKitchenLayout ?? (next => { setKitchenDraft(next); return true; })}
                temporary={Boolean(kitchenDraft)} persistent={Boolean(onSaveKitchenLayout)}
                groups={displayGroups} search={search} revealInventory={statusFilter !== 'all'}
                visibleLocationIds={visibleGroups.map(group => group.cat.id)}
                preserveInventoryEditor={stockGroups.some(group => group.items.some(item => isEditing(item.id)))} selectedLocationId={selectedLocation === 'all' ? null : selectedLocation.slice('location:'.length)}
                onChooseMappedLocation={chooseManualLocation}
                onSelectLocation={selectKitchenLocation}>
                {inventoryResults}
              </KitchenLayoutView>
            </div>
          </div>
        </div>
      )}

      {selectedProductDetail && stockView === 'stock' && <CatalogProductDialog key={selectedProductDetail.id}
        product={detailProducts.get(selectedProductDetail.id)} fallbackName={selectedProductDetail.name}
        stock={stockGroups.flatMap(group => group.items)} locations={displayLocations} freezerLayouts={placements}
        priceHistory={productDetail?.priceHistory} priceHistoryDate={productDetail?.priceHistoryDate}
        renderPriceEditor={productDetail?.renderPriceEditor} renderProductEditor={productDetail?.renderProductEditor}
        initiallyOpen={selectedProductDetail.edit} onEditPlacement={stock => {
          const group=stockGroups.find(row=>row.items.some(item=>item.id===stock.id));
          if(group){setSelectedProductDetail(null);editExistingPlacement(stock.id,group.cat.id,true);}
        }} busy={productDetail?.busy}
        getReturnFocus={() => productDetailTrigger.current} onClose={() => setSelectedProductDetail(null)} t={t} formats={formats}/>}
      {stockView === 'log' && (
        <ActivityView
          entries={stockLog}
          heading={t('shared.inventory.movements', { count: quantity(stockLog.length) })}
          t={t} formats={formats}
          searchControl={searchBox(t('inventory.search.product'))}
          empty={t('inventory.stock.emptyMovements')}
        />
      )}
    </>
  );
}
