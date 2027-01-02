import { alphabetical } from '../../utils/alphabetical.js';
import { inventoryQuantity, useInventoryLocale } from './inventoryLocale.js';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import { KitchenLayoutEditor } from './KitchenLayoutEditor.jsx';
import { KITCHEN_OBJECT_TYPES, KITCHEN_STORAGE_TYPES, projectKitchenInventory, updateKitchenFurniture } from './kitchenLayoutRules.js';
import { KitchenFurnitureDrawing } from './KitchenFurnitureDrawing.jsx';
import { kitchenFurnitureName } from './kitchenPresentation.js';
import { KitchenLocationAssignment } from './KitchenLocationAssignment.jsx';
import { createKitchenPreview } from './kitchenLayoutPreview.js';
import './kitchenLayout.css';

const isStorage = item => KITCHEN_STORAGE_TYPES.includes(item.type);

export function KitchenLayoutView({ layout: savedLayout, isPreview = true, groups = [],
  selectedLocationId = null, onSelectLocation, onChooseMappedLocation, onApplyLayout, onCreateLocation, autoLocations = false, temporary = false, persistent = false, search = '', revealInventory = false, preserveInventoryEditor = false, visibleLocationIds = [], active = true, desktop = false, children }) {
  const { t, formats } = useInventoryLocale();
  const layout = savedLayout ?? createKitchenPreview(t);
  const quantity = value => inventoryQuantity(formats, value);
  const productCount = count => t('inventory.stock.productCount', { count, formattedCount: quantity(count) });
  const locationLabel = item => item.location
    ? t('inventory.kitchen.locationSummary', { name: item.location.canonicalName ?? item.location.name, products: productCount(item.items.length) })
    : t('inventory.kitchen.unassigned');
  const searchLabel = count => t('inventory.kitchen.matches', { count: quantity(count) });
  const [editing, setEditing] = useState(null);
  const [assignment, setAssignment] = useState(null);
  const [assignmentSaving, setAssignmentSaving] = useState(false);
  const [assignmentError, setAssignmentError] = useState('');
  const activeAssignmentRef = useRef(null);
  const selectionTriggerRef = useRef(null);
  const restoreFocusRef = useRef(false);
  const submittingRef = useRef(null);
  const activeEditorRef = useRef(null);
  const stagePanelRef = useRef(null);
  const workspaceRef = useRef(null);
  const resultsId = useId();
  const [selectedWallId, setSelectedWallId] = useState(null);
  const [selectedFurnitureId, setSelectedFurnitureId] = useState(null);
  const [showAllLocations, setShowAllLocations] = useState(false);
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) {
    setWasActive(active);
    if (!active) {
      setEditing(null);
      setAssignment(null);
      setAssignmentSaving(false);
      setAssignmentError('');
      setSelectedWallId(null);
      setSelectedFurnitureId(null);
      setShowAllLocations(false);
    }
  }
  const searching = Boolean(search.trim());
  const { walls, unassigned, matchCount, unassignedMatchCount } = projectKitchenInventory(layout, groups, search);
  const matchingWallCount = walls.filter(candidate => candidate.matchCount > 0).length;
  const matchLabel = item => searching ? ` · ${searchLabel(item.matchCount)}` : '';
  const wall = walls.find(candidate => candidate.id === selectedWallId) ?? walls[0];
  const selectedFurniture = wall?.furniture.find(item => item.id === selectedFurnitureId &&
    (item.location?.id ?? null) === selectedLocationId);
  const selectedGroup = groups.find(group => group.cat.id === selectedLocationId);

  function closeAssignment(restoreFocus = false) {
    activeAssignmentRef.current = null;
    setAssignment(null);
    setAssignmentSaving(false);
    setAssignmentError('');
    if (restoreFocus) restoreFocusRef.current = true;
  }

  function selectFurniture(item, event) {
    if (assignmentSaving) return;
    closeAssignment();
    selectionTriggerRef.current = event.currentTarget;
    setSelectedFurnitureId(item.id);
    setShowAllLocations(false);
    // An unmapped selection releases the location filter; other filters stay intact.
    // This is a presentation action, not an inventory transfer.
    onSelectLocation?.(item.location?.id ?? null);
    if (item.location?.id) onChooseMappedLocation?.(item.location.id);
  }

  function clearSelection(showAll = false) {
    closeAssignment();
    setSelectedFurnitureId(null);
    setShowAllLocations(showAll);
    onSelectLocation?.(null);
  }

  function isSelected(item) {
    return item.location ? selectedLocationId === item.location.id : selectedFurniture?.id === item.id;
  }

  function openAssignment(unlink = false) {
    if (isPreview || !onApplyLayout || assignmentSaving || !selectedFurniture || !isStorage(selectedFurniture)) return;
    const session = {
      expected: structuredClone(layout), wallId: wall.id, furnitureId: selectedFurniture.id,
      originalId: selectedFurniture.locationId, name: kitchenFurnitureName(wall.name, selectedFurniture.name), isObject: KITCHEN_OBJECT_TYPES.includes(selectedFurniture.type), unlink
    };
    activeAssignmentRef.current = session;
    setAssignment(session);
    setAssignmentError('');
  }

  async function saveAssignment(locationId) {
    const session = assignment;
    if (!session || activeAssignmentRef.current !== session || submittingRef.current === session) return;
    setAssignmentError('');
    if (JSON.stringify(layout) !== JSON.stringify(session.expected)) {
      setAssignmentError(t('inventory.kitchen.assignmentChanged'));
      return;
    }
    const categories = groups.filter(group => !group.virtual).map(group => group.cat);
    const failed = () => {
      if (activeAssignmentRef.current === session) setAssignmentError(t('inventory.kitchen.assignmentFailed'));
    };
    try {
      const next = updateKitchenFurniture(session.expected, session.wallId, session.furnitureId, { locationId }, categories);
      submittingRef.current = session;
      setAssignmentSaving(true);
      const onSaved = () => {
        if (activeAssignmentRef.current !== session) return;
        closeAssignment(true);
        setSelectedWallId(session.wallId);
        setSelectedFurnitureId(session.furnitureId);
        onSelectLocation?.(locationId);
      };
      const result = await onApplyLayout(next, session.expected, onSaved);
      if (result === true || result === undefined) onSaved();
      else if (result === false) failed();
    } catch { failed(); }
    finally {
      if (submittingRef.current === session) submittingRef.current = null;
      if (activeAssignmentRef.current === session) setAssignmentSaving(false);
    }
  }

  function openEditor() {
    if (assignmentSaving) return;
    closeAssignment();
    const session = { initial: isPreview ? null : structuredClone(layout) };
    activeEditorRef.current = session;
    setEditing(session);
  }

  function cancelEditor() {
    activeEditorRef.current = null;
    setEditing(null);
  }

  useLayoutEffect(() => {
    if (!active) {
      activeEditorRef.current = null;
      activeAssignmentRef.current = null;
    }
  }, [active]);

  useLayoutEffect(() => {
    if (!assignment && restoreFocusRef.current) {
      restoreFocusRef.current = false;
      selectionTriggerRef.current?.focus();
    }
  }, [assignment]);

  const desktopPlan = active && desktop && !editing;
  useLayoutEffect(() => {
    if (!desktopPlan || !stagePanelRef.current) return undefined;
    const panel = stagePanelRef.current;
    const workspace = workspaceRef.current;
    function measure() {
      const top = panel.getBoundingClientRect().top + window.scrollY;
      // Inventory sits alongside the complete elevation on desktop.
      const height = Math.max(140, window.innerHeight - top - 36);
      workspace.style.setProperty('--kitchen-available-height', `${height}px`);
    }
    measure();
    const observer = globalThis.ResizeObserver ? new ResizeObserver(measure) : null;
    observer?.observe(workspace);
    if (workspace.closest('main')) observer?.observe(workspace.closest('main'));
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      workspace.style.removeProperty('--kitchen-available-height');
    };
  }, [desktopPlan, wall?.id]);

  const editor = editing && <KitchenLayoutEditor initialLayout={editing.initial} persistent={persistent} autoLocations={autoLocations}
    categories={groups.filter(group => !group.virtual).map(group => group.cat)}
    onCancel={cancelEditor} onApply={next => {
      const onSaved = () => {
        // A recovered operation may finish after a different draft was opened.
        // Only close the editor that submitted this exact save.
        if (activeEditorRef.current !== editing) return;
        activeEditorRef.current = null;
        setEditing(null);
        setSelectedWallId(null);
        setSelectedFurnitureId(null);
        setShowAllLocations(false);
        onSelectLocation?.(null);
      };
      const result = onApplyLayout(next, editing.initial, onSaved);
      if (result === true || result === undefined) onSaved();
      return result;
    }}/>;

  const editButton = (onApplyLayout && <button type="button" className="secondary kitchen-edit-trigger" aria-label={t('inventory.kitchen.editLayout')} title={t('inventory.kitchen.editLayout')} disabled={assignmentSaving} onClick={openEditor}>
          <Pencil size={18} aria-hidden="true"/> <span className="kitchen-wide-label">{t('inventory.kitchen.editLayout')}</span>
        </button>);
  const status = <>
      {temporary && <p className="kitchen-layout-preview">{t('inventory.kitchen.temporary')}</p>}
      {isPreview && <p className="kitchen-layout-preview">{t('inventory.kitchen.preview')}</p>}
      {searching && (
        <p className="kitchen-search-summary" aria-live="polite">
          <b>{searchLabel(matchCount)}</b> · {t('inventory.kitchen.matchingWalls', { count: matchingWallCount, formattedCount: quantity(matchingWallCount) })}
          {unassignedMatchCount > 0 && <> · {t('inventory.kitchen.unassignedMatches', { count: quantity(unassignedMatchCount) })}</>}
          <small>{t('inventory.kitchen.searchHelp')}</small>
        </p>
      )}
  </>;
  const wallSelector = wall && (
          <div className="kitchen-wall-selector" role="group" aria-label={t('inventory.kitchen.chooseWall')}>
            {alphabetical(walls, formats.locale).map(candidate => (
              <button key={candidate.id} type="button" className="secondary" aria-pressed={candidate.id === wall.id}
                data-search-match={searching && candidate.matchCount > 0}
                disabled={assignmentSaving} onClick={() => {
                  closeAssignment();
                  setSelectedWallId(candidate.id);
                  setSelectedFurnitureId(null);
                  setShowAllLocations(false);
                  if (candidate.id !== wall.id && (desktopPlan || selectedFurniture)) onSelectLocation?.(null);
                }}>
                {candidate.name}{searching && <small className="kitchen-wall-matches">{searchLabel(candidate.matchCount)}</small>}
              </button>
            ))}
          </div>
  );
  const elevation = wall && (
          <div className="kitchen-elevation-stage" style={{ '--kitchen-wall-ratio': wall.width / wall.height }}>
            <svg className="kitchen-elevation" viewBox={`0 0 ${wall.width} ${wall.height}`} aria-hidden="true" focusable="false">
              <rect width={wall.width} height={wall.height} fill="var(--color-canvas)"/>
              {wall.furniture.map(item => <KitchenFurnitureDrawing key={item.id} item={item} wallName={wall.name}/>)}
            </svg>
            {wall.furniture.filter(isStorage).map(item => (
              <button key={item.id} type="button" className="kitchen-furniture-hitbox"
                aria-label={t('inventory.kitchen.planItem', { name: kitchenFurnitureName(wall.name, item.name), location: locationLabel(item), matches: matchLabel(item), x: quantity(item.x), y: quantity(item.y) })}
                data-search-match={searching && item.matchCount > 0}
                aria-pressed={isSelected(item)} aria-controls={resultsId}
                style={{ left: `${item.x / wall.width * 100}%`, top: `${item.y / wall.height * 100}%`,
                  width: `${item.width / wall.width * 100}%`, height: `${item.height / wall.height * 100}%` }}
                disabled={assignmentSaving} onClick={event => selectFurniture(item, event)}/>
            ))}
          </div>
  );
  // The drawing is the primary interaction. A compact native selector offers
  // the same choices for touch and keyboard use without a redundant list.
  const storageFurniture = wall?.furniture.filter(isStorage) ?? [];
  const hasObjects = storageFurniture.some(item => KITCHEN_OBJECT_TYPES.includes(item.type));
  const pickerLabel = t(hasObjects ? 'inventory.kitchen.selectStorageObject' : 'inventory.kitchen.selectCabinet');
  const cabinetPicker = storageFurniture.length > 0 && (
    <div className="kitchen-cabinet-picker">
      <select aria-label={pickerLabel} aria-controls={resultsId}
        value={selectedFurniture?.id ?? ''} disabled={assignmentSaving} onChange={event => {
          const item = storageFurniture.find(candidate => candidate.id === event.target.value);
          if (item) selectFurniture(item, event);
          else clearSelection();
        }}>
        <option value="">{pickerLabel}</option>
        {alphabetical(storageFurniture, formats.locale).map(item => <option key={item.id} value={item.id}>
          {kitchenFurnitureName(wall.name, item.name)} · {locationLabel(item)}{matchLabel(item)}
        </option>)}
      </select>
    </div>
  );
  const selectionActions = <>
      {selectedFurniture && !selectedFurniture.location && (
        <p className="kitchen-selection-note">{t('inventory.kitchen.unassignedNote')}</p>
      )}
      {assignment ? <KitchenLocationAssignment session={assignment} layout={layout} groups={groups}
          saving={assignmentSaving} error={assignmentError} onCreateLocation={onCreateLocation} autoLocations={autoLocations} onConfirm={saveAssignment} onCancel={() => closeAssignment(true)}/>
          : selectedFurniture && isStorage(selectedFurniture) && !isPreview && onApplyLayout &&
          <div className="kitchen-assignment-actions kitchen-editor-actions">
            <button type="button" className="secondary" onClick={() => openAssignment()}>
              {t(selectedFurniture.locationId ? 'inventory.kitchen.changeAssignment' : 'inventory.kitchen.assignLocation')}
            </button>
            {selectedFurniture.locationId && <button type="button" className="secondary" onClick={() => openAssignment(true)}>
              {t('inventory.kitchen.unlinkLocation')}
            </button>}
          </div>
      }
  </>;
  const selectedUnmapped = Boolean(selectedFurniture && !selectedFurniture.location);
  const displayInventory = !active || Boolean(editing) || preserveInventoryEditor || Boolean(selectedGroup) || showAllLocations ||
    (!selectedUnmapped && (searching || revealInventory));
  const selectedName = selectedFurniture ? kitchenFurnitureName(wall.name, selectedFurniture.name) : null;
  const mappedSelection = Boolean(selectedGroup);
  // When the stock card already names the cabinet, its heading and count are
  // sufficient. Keep a distinct cabinet name visible when a location is shared
  // or differently named, or filters hide the actual stock card.
  const needsCabinetHeading = mappedSelection && selectedName &&
    (selectedName !== selectedGroup.cat.name || !visibleLocationIds.includes(selectedLocationId));
  const selectionContext = active && !editing && (
    <div className="card kitchen-selected-context">
      {!mappedSelection && <h2>{selectedName ?? t('inventory.kitchen.productsTitle')}</h2>}
      {!selectedFurniture && !selectedGroup && !displayInventory && <p className="muted">{t(storageFurniture.length ? (hasObjects ? 'inventory.kitchen.selectStorageObjectHelp' : 'inventory.kitchen.selectCabinetHelp') : 'inventory.kitchen.noStorageCabinets')}</p>}
      {selectionActions}
      {(!showAllLocations || selectedGroup || selectedFurniture) && <button type="button" className="secondary" disabled={assignmentSaving}
        onClick={() => clearSelection(true)}>{t('inventory.kitchen.showAll')}</button>}
      {unassigned.length > 0 && !showAllLocations && <p className="muted kitchen-inventory-note">
        {t('inventory.kitchen.unassignedLocations', { count: unassigned.length, formattedCount: quantity(unassigned.length) })}
      </p>}
    </div>
  );

  return (
    <section ref={workspaceRef} className="kitchen-workspace" data-desktop-plan={desktopPlan}
      aria-label={active && !editing ? t('inventory.kitchen.wallView') : undefined}>
      {active && editing && editor}
      {active && !editing && <div className="card kitchen-layout">
        <div className="kitchen-editor-heading">
          {desktopPlan ? wallSelector : <h2>{t('inventory.kitchen.title')}</h2>}
          {desktopPlan && cabinetPicker}
          {editButton}
        </div>
        <div className="kitchen-status">{status}</div>
        {!wall ? <div ref={stagePanelRef} className="kitchen-stage-panel"><p className="muted">{t('inventory.kitchen.noWalls')}</p></div> : <>
          {!desktopPlan && wallSelector}
          {!desktopPlan && cabinetPicker}
          <div ref={stagePanelRef} className="kitchen-stage-panel">{elevation}</div>
        </>}
      </div>}
      {/* Keep the existing inventory tree mounted here across view changes,
          so an open stock editor and its unsaved values are not lost. */}
      <div id={resultsId} className="kitchen-inventory-results"
        role={active && !editing ? 'region' : undefined}
        aria-label={active && !editing ? t('inventory.kitchen.productsRegion') : undefined}>
        {!mappedSelection && selectionContext}
        {active && !editing && needsCabinetHeading && <h2 className="kitchen-selected-cabinet-heading">{selectedName}</h2>}
        <div hidden={!displayInventory}>{children}</div>
        {mappedSelection && selectionContext}
      </div>
    </section>
  );
}
