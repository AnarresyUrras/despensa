import { useLayoutEffect, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import { KitchenLayoutEditor } from './KitchenLayoutEditor.jsx';
import { KITCHEN_STORAGE_TYPES, projectKitchenInventory } from './kitchenLayoutRules.js';
import { KitchenFurnitureDrawing } from './KitchenFurnitureDrawing.jsx';
import { createKitchenPreview } from './kitchenLayoutPreview.js';
import './kitchenLayout.css';

const preview = createKitchenPreview();

const productCount = count => `${count} ${count === 1 ? 'Produkt' : 'Produkte'}`;
const isStorage = item => KITCHEN_STORAGE_TYPES.includes(item.type);
const locationLabel = item => item.location ? `${item.location.name} · ${productCount(item.items.length)}` : 'Nicht zugeordnet';
const searchLabel = count => `${count} Treffer`;

export function KitchenLayoutView({ layout = preview, isPreview = true, groups = [],
  selectedLocationId = null, onSelectLocation, onApplyLayout, temporary = false, persistent = false, search = '', active = true, desktop = false, children }) {
  const [editing, setEditing] = useState(null);
  const activeEditorRef = useRef(null);
  const stagePanelRef = useRef(null);
  const workspaceRef = useRef(null);
  const sidePanelRef = useRef(null);
  const [selectedWallId, setSelectedWallId] = useState(null);
  const [selectedFurnitureId, setSelectedFurnitureId] = useState(null);
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) {
    setWasActive(active);
    if (!active) {
      setEditing(null);
      setSelectedWallId(null);
      setSelectedFurnitureId(null);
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

  function selectFurniture(item) {
    setSelectedFurnitureId(item.id);
    // An unmapped selection releases the location filter; other filters stay intact.
    // This is a presentation action, not an inventory transfer.
    onSelectLocation?.(item.location?.id ?? null);
  }

  function isSelected(item) {
    return item.location ? selectedLocationId === item.location.id : selectedFurniture?.id === item.id;
  }

  function openEditor() {
    const session = { initial: isPreview ? null : structuredClone(layout) };
    activeEditorRef.current = session;
    setEditing(session);
  }

  function cancelEditor() {
    activeEditorRef.current = null;
    setEditing(null);
  }

  useLayoutEffect(() => {
    if (!active) activeEditorRef.current = null;
  }, [active]);

  const desktopPlan = active && desktop && !editing;
  useLayoutEffect(() => {
    if (!desktopPlan || !stagePanelRef.current) return undefined;
    const panel = stagePanelRef.current;
    const workspace = workspaceRef.current;
    function measure() {
      const top = panel.getBoundingClientRect().top + window.scrollY;
      const height = Math.max(140, window.innerHeight - top - 36);
      workspace.style.setProperty('--kitchen-available-height', `${height}px`);
    }
    measure();
    if (sidePanelRef.current) sidePanelRef.current.scrollTop = 0;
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

  const editor = editing && <KitchenLayoutEditor initialLayout={editing.initial} persistent={persistent}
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
        onSelectLocation?.(null);
      };
      const result = onApplyLayout(next, editing.initial, onSaved);
      if (result === true || result === undefined) onSaved();
      return result;
    }}/>;

  const editButton = (onApplyLayout && <button type="button" className="secondary kitchen-edit-trigger" aria-label="Küchenlayout bearbeiten" title="Küchenlayout bearbeiten" onClick={openEditor}>
          <Pencil size={18} aria-hidden="true"/> <span className="kitchen-wide-label">Küchenlayout bearbeiten</span>
        </button>);
  const status = <>
      {temporary && <p className="kitchen-layout-preview">Temporärer Entwurf – noch nicht dauerhaft gespeichert.</p>}
      {isPreview && <p className="kitchen-layout-preview">Beispielansicht – noch nicht eingerichtet. Deine Lagerorte sind noch nicht zugeordnet.</p>}
      {searching && (
        <p className="kitchen-search-summary" aria-live="polite">
          <b>{searchLabel(matchCount)}</b> · {matchingWallCount} {matchingWallCount === 1 ? 'Wand' : 'Wände'}
          {unassignedMatchCount > 0 && <> · {unassignedMatchCount} ohne Möbelzuordnung</>}
          <small>Suche im gesamten Vorrat. Treffer sind gestrichelt markiert; die Filter der Produktliste bleiben aktiv.</small>
        </p>
      )}
  </>;
  const wallSelector = wall && (
          <div className="kitchen-wall-selector" role="group" aria-label="Küchenwand auswählen">
            {walls.map(candidate => (
              <button key={candidate.id} type="button" className="secondary" aria-pressed={candidate.id === wall.id}
                data-search-match={searching && candidate.matchCount > 0}
                onClick={() => {
                  setSelectedWallId(candidate.id);
                  setSelectedFurnitureId(null);
                  if (desktopPlan && candidate.id !== wall.id) onSelectLocation?.(null);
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
              {wall.furniture.map(item => <KitchenFurnitureDrawing key={item.id} item={item}/>)}
            </svg>
            {wall.furniture.filter(isStorage).map(item => (
              <button key={item.id} type="button" className="kitchen-furniture-hitbox"
                aria-label={`${item.name}: ${locationLabel(item)}${matchLabel(item)} (Plan, ${item.x}, ${item.y})`}
                data-search-match={searching && item.matchCount > 0}
                aria-pressed={isSelected(item)}
                style={{ left: `${item.x / wall.width * 100}%`, top: `${item.y / wall.height * 100}%`,
                  width: `${item.width / wall.width * 100}%`, height: `${item.height / wall.height * 100}%` }}
                onClick={() => selectFurniture(item)}/>
            ))}
          </div>
  );
  const listedFurniture = desktopPlan ? wall?.furniture.filter(isStorage) : wall?.furniture;
  const furnitureList = wall && <>
            {listedFurniture.length ? (
              <ul>{listedFurniture.map(item => (
                <li key={item.id}>{isStorage(item) ? (
                  <button type="button" className="secondary kitchen-furniture-choice" aria-pressed={isSelected(item)}
                    aria-label={`${item.name}: ${locationLabel(item)}${matchLabel(item)} (Liste, ${item.x}, ${item.y})`}
                    data-search-match={searching && item.matchCount > 0}
                    onClick={() => selectFurniture(item)}>
                    <b>{item.name}</b><small>{locationLabel(item)}{matchLabel(item)}</small>
                  </button>
                ) : item.name}</li>
              ))}</ul>
            ) : <p className="muted">Noch keine Möbel.</p>}
  </>;
  const notes = <>
          {selectedFurniture && !selectedFurniture.location && (
            <p className="kitchen-selection-note"><b>{selectedFurniture.name}</b> – Nicht zugeordnet. Es werden keine Produkte verschoben.</p>
          )}
      {selectedGroup && (
        <div className="kitchen-location-selection">
          <p><b>{selectedGroup.cat.name}</b> · {productCount(selectedGroup.items.length)} im Lagerort</p>
          <button type="button" className="secondary" onClick={() => {
            setSelectedFurnitureId(null);
            onSelectLocation?.(null);
          }}>Alle Lagerorte anzeigen</button>
        </div>
      )}
      {unassigned.length > 0 && <p className="muted kitchen-inventory-note">Nicht im Küchenplan zugeordnet: {unassigned.length} {unassigned.length === 1 ? 'Lagerort' : 'Lagerorte'}.</p>}
      <p className="muted kitchen-inventory-note">{selectedGroup ? `Die Produkte des gewählten Lagerorts findest du ${desktopPlan ? 'im Seitenpanel' : 'darunter'}. Aktive Filter gelten weiterhin.` : `Alle Produkte findest du weiterhin in den Lagerorten ${desktopPlan ? 'im Seitenpanel' : 'darunter'}.`}</p>
  </>;

  return (
    <section ref={workspaceRef} className="kitchen-workspace" data-desktop-plan={desktopPlan}
      aria-label={active && !editing ? 'Meine Küche – Wandansicht' : undefined}>
      {active && editing && editor}
      {active && !editing && <div className="card kitchen-layout">
        <div className="kitchen-editor-heading">
          {desktopPlan ? wallSelector : <h2>Meine Küche</h2>}
          {editButton}
        </div>
        <div className="kitchen-status">{status}</div>
        {!wall ? <div ref={stagePanelRef} className="kitchen-stage-panel"><p className="muted">Noch keine Küchenwände eingerichtet.</p></div> : <>
          {!desktopPlan && wallSelector}
          <div ref={stagePanelRef} className="kitchen-stage-panel">{elevation}</div>
          {!desktopPlan && <details className="kitchen-furniture-alternative">
            <summary>Möbel dieser Wand ({wall.furniture.length})</summary>
            {furnitureList}
          </details>}
        </>}
        {!desktopPlan && notes}
      </div>}
      <div ref={sidePanelRef} className="kitchen-side-panel" role={desktopPlan ? 'region' : undefined}
        aria-label={desktopPlan ? 'Schränke und Produkte' : undefined} tabIndex={desktopPlan ? 0 : undefined}>
        {desktopPlan && <div className="kitchen-desktop-furniture kitchen-furniture-alternative">
          <h2>Schränke</h2>
          {furnitureList}
          {notes}
        </div>}
        {children}
      </div>
    </section>
  );
}
