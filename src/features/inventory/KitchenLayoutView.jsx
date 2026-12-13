import { useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import { KitchenLayoutEditor } from './KitchenLayoutEditor.jsx';
import { KITCHEN_STORAGE_TYPES, projectKitchenInventory } from './kitchenLayoutRules.js';
import { kitchenLabelColor } from './kitchenPresentation.js';
import { createKitchenPreview } from './kitchenLayoutPreview.js';
import './kitchenLayout.css';

const preview = createKitchenPreview();

// Draw an elevation in grid coordinates. The visible furniture list provides
// a readable alternative when a wall is too small to read its SVG labels.
function FurnitureDrawing({ item }) {
  const { x, y, width, height, color, type, name } = item;
  const foreground = kitchenLabelColor(color);
  const handle = ['upper-cabinet', 'lower-cabinet', 'tall-cabinet', 'refrigerator'].includes(type);
  const labelSize = Math.min(0.7, width / Math.max(3, name.length) * 1.65);
  const showCount = item.location !== null && height >= 2;
  return (
    <svg x={x} y={y} width={width} height={height} viewBox={`0 0 ${width} ${height}`} overflow="hidden">
      <rect x="0.05" y="0.05" width={width - 0.1} height={height - 0.1} rx="0.18"
        fill={color} stroke="var(--color-control-border)" strokeWidth="0.08"/>
      {handle && (
        <rect x={width - 0.48} y={height / 2 - 0.35} width="0.14" height="0.7" rx="0.07" fill="var(--color-muted)"/>
      )}
      {type === 'drawer' && [1 / 3, 2 / 3].map(fraction => (
        <line key={fraction} x1="0.1" y1={height * fraction} x2={width - 0.1} y2={height * fraction}
          stroke="var(--color-control-border)" strokeWidth="0.06"/>
      ))}
      <text x={width / 2} y={height / 2 - (showCount ? 0.35 : 0)} dominantBaseline="middle" textAnchor="middle"
        fontSize={labelSize} fontWeight="600" fill={foreground}>{name}</text>
      {showCount && <text x={width / 2} y={height / 2 + 0.45} textAnchor="middle"
        fontSize={Math.min(0.55, width / 8)} fill={foreground}>{productCount(item.items.length)}</text>}
    </svg>
  );
}

const productCount = count => `${count} ${count === 1 ? 'Produkt' : 'Produkte'}`;
const isStorage = item => KITCHEN_STORAGE_TYPES.includes(item.type);
const locationLabel = item => item.location ? `${item.location.name} · ${productCount(item.items.length)}` : 'Nicht zugeordnet';
const searchLabel = count => `${count} Treffer`;

export function KitchenLayoutView({ layout = preview, isPreview = true, groups = [],
  selectedLocationId = null, onSelectLocation, onApplyLayout, temporary = false, persistent = false, search = '' }) {
  const [editing, setEditing] = useState(null);
  const activeEditorRef = useRef(null);
  const [selectedWallId, setSelectedWallId] = useState(null);
  const [selectedFurnitureId, setSelectedFurnitureId] = useState(null);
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

  if (editing) return <KitchenLayoutEditor initialLayout={editing.initial} persistent={persistent}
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

  return (
    <section className="card kitchen-layout" aria-label="Meine Küche – Wandansicht">
      <div className="kitchen-editor-heading">
        <h2>Meine Küche</h2>
        {onApplyLayout && <button type="button" className="secondary kitchen-edit-trigger" aria-label="Küchenlayout bearbeiten" title="Küchenlayout bearbeiten" onClick={openEditor}>
          <Pencil size={18} aria-hidden="true"/> <span className="kitchen-wide-label">Küchenlayout bearbeiten</span>
        </button>}
      </div>
      {temporary && <p className="kitchen-layout-preview">Temporärer Entwurf – noch nicht dauerhaft gespeichert.</p>}
      {isPreview && <p className="kitchen-layout-preview">Beispielansicht – noch nicht eingerichtet. Deine Lagerorte sind noch nicht zugeordnet.</p>}
      {searching && (
        <p className="kitchen-search-summary" aria-live="polite">
          <b>{searchLabel(matchCount)}</b> · {matchingWallCount} {matchingWallCount === 1 ? 'Wand' : 'Wände'}
          {unassignedMatchCount > 0 && <> · {unassignedMatchCount} ohne Möbelzuordnung</>}
          <small>Suche im gesamten Vorrat. Treffer sind gestrichelt markiert; die Filter der Produktliste bleiben aktiv.</small>
        </p>
      )}
      {!wall ? (
        <p className="muted">Noch keine Küchenwände eingerichtet.</p>
      ) : (
        <>
          <div className="kitchen-wall-selector" role="group" aria-label="Küchenwand auswählen">
            {walls.map(candidate => (
              <button key={candidate.id} type="button" className="secondary" aria-pressed={candidate.id === wall.id}
                data-search-match={searching && candidate.matchCount > 0}
                onClick={() => { setSelectedWallId(candidate.id); setSelectedFurnitureId(null); }}>
                {candidate.name}{searching && <small className="kitchen-wall-matches">{searchLabel(candidate.matchCount)}</small>}
              </button>
            ))}
          </div>
          <div className="kitchen-elevation-stage" style={{ '--kitchen-wall-ratio': wall.width / wall.height }}>
            <svg className="kitchen-elevation" viewBox={`0 0 ${wall.width} ${wall.height}`} aria-hidden="true" focusable="false">
              <rect width={wall.width} height={wall.height} fill="var(--color-canvas)"/>
              {wall.furniture.map(item => <FurnitureDrawing key={item.id} item={item}/>)}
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
          <details className="kitchen-furniture-alternative">
            <summary>Möbel dieser Wand ({wall.furniture.length})</summary>
            {wall.furniture.length ? (
              <ul>{wall.furniture.map(item => (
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
          </details>
          {selectedFurniture && !selectedFurniture.location && (
            <p className="kitchen-selection-note"><b>{selectedFurniture.name}</b> – Nicht zugeordnet. Es werden keine Produkte verschoben.</p>
          )}
        </>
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
      <p className="muted kitchen-inventory-note">{selectedGroup ? 'Die Produkte des gewählten Lagerorts findest du darunter. Aktive Filter gelten weiterhin.' : 'Alle Produkte findest du weiterhin in den Lagerorten darunter.'}</p>
    </section>
  );
}
