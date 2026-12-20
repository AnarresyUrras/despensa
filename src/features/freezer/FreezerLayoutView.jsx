import { useEffect, useId, useRef, useState } from 'react';
import { CookingPot, Package, Pencil, Trash2 } from 'lucide-react';
import { getAvailableQuantity } from '../../domain/stockPackageRules.js';
import { hasStockInFreezerBoxes } from '../../domain/stockFreezerPlacement.js';
import { FreezerLocationPicker } from './FreezerLocationPicker.jsx';
import { beginFreezerPointerDrag } from './freezerPointerDrag.js';
import './freezerInventory.css';
import {
  createFreezerLayout,
  updateFreezerLayout,
  renameFreezerCompartment,
  removeFreezerLayout,
  groupFreezerMeals,
  defaultFreezerLevel,
  saveFreezerPreference,
  hasOccupiedFreezerCompartment,
  freezerLevelCells,
  setFreezerCompartmentEnabled
} from './freezerLayoutRules.js';

import { FreezerLevelButtons } from './FreezerLevelButtons.jsx';
import { mealLocationKey, readMealLocations } from './mealLocationRules.js';
const gridStyle = columns => ({
  gridTemplateColumns: `repeat(${columns}, minmax(112px, 1fr))`
});
const sameLayout = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function LayoutEditor({ original, meals, stock, onSave, onCancel }) {
  const [draft, setDraft] = useState(() => original
    ? structuredClone(original)
    : createFreezerLayout({ name: 'Neuer Gefrierschrank', levels: 1, rows: 1, columns: 1 }));
  const [level, setLevel] = useState(0);
  const [showPreferenceHelp, setShowPreferenceHelp] = useState(false);
  const preferenceHelpId = useId();
  const [error, setError] = useState('');
  function resize(field, value) {
    try {
      const next = updateFreezerLayout(draft, { ...draft, [field]: Number(value),
        name: draft.name.trim() || 'Neuer Gefrierschrank' }, meals, undefined, stock);
      setDraft({ ...next, name: draft.name });
      setLevel(Math.min(level, next.levels - 1));
      setError('');
    } catch {
      setError('Raster ungültig oder eine zu entfernende Box ist belegt. Maximal 100 Boxen.');
    }
  }
  function toggleCompartment(position, enabled) {
    try {
      setDraft(setFreezerCompartmentEnabled(draft, position, enabled, meals, undefined, stock));
      setError('');
    } catch {
      setError('Eine belegte Box kann nicht entfernt werden. Bitte zuerst die Gerichte verschieben.');
    }
  }
  function submit(event) {
    event.preventDefault();
    try {
      let next = updateFreezerLayout(draft, draft, meals);
      for (const box of next.compartments) {
        next = renameFreezerCompartment(next, box.id, box.name);
      }
      setError('');
      onSave(original, next, onCancel);
    } catch {
      setError('Bitte gültige Namen und Abmessungen eingeben.');
    }
  }
  return (
    <form className="card form-card freezer-plan-editor" onSubmit={submit}>
      <h2>{original ? 'Gefrierschrank bearbeiten' : 'Gefrierschrank hinzufügen'}</h2>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: '8px 12px' }}>
        <label style={{ flex: '1 1 180px', minWidth: 0 }}>Name des Gefrierschranks
          <input required value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })}
            style={{ minHeight: 44, boxSizing: 'border-box', minWidth: 0, width: '100%' }}/>
        </label>
        {Object.entries({ levels: 'Ebenen', rows: 'Reihen', columns: 'Spalten' }).map(([field, label]) => (
          <div key={field} role="group" aria-label={label}
            style={{ flex: '0 0 auto', display: 'grid', gap: 4 }}>
            <span style={{ fontSize: 12, fontWeight: 600, textAlign: 'center' }}>{label}</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button type="button" className="secondary" aria-label={`${label} verringern`}
                style={{ width: 44, minWidth: 44, height: 44, minHeight: 44, padding: 0, justifyContent: 'center' }}
                disabled={draft[field] <= 1} onClick={() => resize(field, draft[field] - 1)}>−</button>
              <output aria-label={`${label} Anzahl`} style={{ minWidth: 20, textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>{draft[field]}</output>
              <button type="button" className="secondary" aria-label={`${label} erhöhen`}
                style={{ width: 44, minWidth: 44, height: 44, minHeight: 44, padding: 0, justifyContent: 'center' }}
                disabled={draft[field] >= 10 || draft.levels * draft.rows * draft.columns / draft[field] * (draft[field] + 1) > 100}
                onClick={() => resize(field, draft[field] + 1)}>+</button>
            </div>
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 12, position: 'relative' }}>
        <label style={{ flexDirection: 'row', alignItems: 'center' }}>
          <input type="checkbox" checked={draft.preferred === true} style={{ width: 'auto' }}
            onChange={event => setDraft({ ...draft, preferred: event.target.checked })}/>
          Bevorzugter Gefrierschrank
        </label>
        <div>
          <button type="button" className="secondary" aria-label="Was bedeutet bevorzugter Gefrierschrank?"
            aria-expanded={showPreferenceHelp} aria-controls={preferenceHelpId}
            onClick={() => setShowPreferenceHelp(value => !value)}
            style={{ borderRadius: '50%', width: 44, height: 44, padding: 0 }}>?</button>
          {showPreferenceHelp && <div id={preferenceHelpId} className="card" role="region"
            aria-label="Bevorzugter Gefrierschrank – Erklärung"
            style={{ position: 'absolute', top: '100%', left: 0, zIndex: 5, width: 'min(320px, 100%)', marginTop: 6, boxShadow: '0 4px 16px #0002' }}>
            <p style={{ marginTop: 0 }}>Beim automatischen Abbuchen geplanter Mahlzeiten werden zuerst die verfügbaren Portionen aus diesem Gefrierschrank verwendet. Reichen sie nicht aus, werden die restlichen Portionen aus anderen Lagerorten abgebucht. Es kann nur einen bevorzugten Gefrierschrank pro Haushalt geben.</p>
            <button type="button" className="secondary" onClick={() => setShowPreferenceHelp(false)}>Schließen</button>
          </div>}
        </div>
      </div>
      <label style={{ flexDirection: 'row', alignItems: 'center', marginTop: 12 }}>
        <input type="checkbox" checked={draft.initialFreezing === true} style={{ width: 'auto' }}
          onChange={event => setDraft({ ...draft, initialFreezing: event.target.checked })}/>
        Standard zum Einfrieren
      </label>
      <small className="muted">Neue Portionen werden standardmäßig hier eingefroren. Das Fach wird beim Kochen ausgewählt.</small>
      <p>{draft.compartments.length} Boxen insgesamt</p>
      <FreezerLevelButtons count={draft.levels} level={level} onChange={setLevel} label="Vorschau – Ebene"/>
      <div className="freezer-plan-scroll" role="region" aria-label="Konfigurationsraster" tabIndex={0}>
        <p className="freezer-plan-edge">Rückseite</p>
        <div className="freezer-plan-grid" style={gridStyle(draft.columns)}>
          {freezerLevelCells(draft, level).map(({ position, compartment: box }) => {
            const coordinate = `${position.row + 1}.${position.column + 1}`;
            return <div key={`${position.level}:${coordinate}`} className="freezer-plan-editor-cell" data-enabled={Boolean(box)}>
              {box ? <>
                <label>Box {coordinate}
                  <input aria-label={`Box ${coordinate} – Name`} required value={box.name}
                    onChange={e => setDraft({ ...draft, compartments: draft.compartments.map(item =>
                      item.id === box.id ? { ...item, name: e.target.value } : item
                    ) })}/>
                </label>
                <button type="button" className="secondary" aria-label={`Box ${coordinate} entfernen`}
                  onClick={() => toggleCompartment(position, false)}>− Box</button>
              </> : <>
                <span className="muted">Keine Box</span>
                <button type="button" className="secondary" aria-label={`Box ${coordinate} hinzufügen`}
                  onClick={() => toggleCompartment(position, true)}>+ Box</button>
              </>}
            </div>;
          })}
        </div>
        <p className="freezer-plan-edge">Vorderseite</p>
      </div>
      {error && <p role="alert" className="notice">{error}</p>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="submit" className="primary">Speichern</button>
        <button type="button" className="secondary" onClick={onCancel}>Abbrechen</button>
      </div>
    </form>
  );
}

function MealTile({ meal, url, disabled, onClick, onPointerDrop, onPointerTarget, matches = false }) {
  const small = meal.small ?? 0;
  const description = `${meal.name}, ${meal.portions} Portionen (${meal.portions - small} M, ${small} S)`;
  const [failedUrl, setFailedUrl] = useState(null);
  const gesture = useRef(null);
  const suppressClick = useRef(false);
  const latestDrop = useRef(onPointerDrop);
  useEffect(() => { latestDrop.current = onPointerDrop; }, [onPointerDrop]);
  useEffect(() => () => gesture.current?.(), []);
  function startPointer(event) {
    if (!onPointerDrop || disabled || event.button !== 0 || event.isPrimary === false) return;
    gesture.current?.();
    suppressClick.current = false;
    gesture.current = beginFreezerPointerDrag(event, {
      onStart: () => { suppressClick.current = true; },
      onTarget: onPointerTarget,
      onFinish: boxId => {
        gesture.current = null;
        if (boxId) latestDrop.current?.(boxId);
      }
    });
  }
  return <button type="button" className="secondary freezer-plan-meal" data-match={matches} disabled={disabled}
    draggable={false} onPointerDown={startPointer} onDragStart={event => event.preventDefault()}
    aria-label={`${meal.name} zuordnen / verschieben, ${meal.portions} Portionen (${meal.portions - small} M, ${small} S)`}
    title={`${description}${meal.location ? ` · ${meal.location}` : ''}`} onClick={event => {
      if (suppressClick.current && event.detail !== 0) return;
      onClick();
    }}
    style={{ cursor: onPointerDrop && !disabled ? 'grab' : undefined,
      touchAction: onPointerDrop ? 'none' : undefined }}>
    {url && failedUrl !== url
      ? <img className="freezer-plan-tile-photo" src={url} alt="" draggable={false} onError={() => setFailedUrl(url)}/>
      : <CookingPot className="freezer-plan-tile-icon" size={14} aria-hidden="true"/>}
    <span className="freezer-plan-tile-text">
      <span className="freezer-plan-tile-name">{meal.name}</span>
      <strong className="freezer-plan-tile-count">{meal.portions} P.</strong>
    </span>
  </button>;
}

function FrozenStockTile({ product, matched }) {
  const available = getAvailableQuantity(product);
  const packages = Number(product.closed) + Number(product.opened);
  const amount = available.status === 'known' && ['g', 'ml', 'Stk'].includes(available.unit)
    ? `${available.estimated ? 'ca. ' : ''}${available.quantity.toLocaleString('de-DE', { maximumFractionDigits: 2 })} ${available.unit}`
    : `${packages} ${packages === 1 ? 'Packung' : 'Packungen'}`;
  return <div className="freezer-plan-meal freezer-plan-stock-tile" data-match={matched}>
    <Package className="freezer-plan-tile-icon" size={14} aria-hidden="true"/>
    <span className="freezer-plan-tile-text">
      <span className="freezer-plan-tile-name">{product.name}</span>
      <small>Zutat · {amount}</small>
    </span>
  </div>;
}

function FreezerGrid({ layout, search, editing, onEdit, onRemove, onEditMeal, dragTarget, fileUrls }) {
  const [activeLevel, setActiveLevel] = useState(null);
  const [deleteFeedback, setDeleteFeedback] = useState('');
  const level = Math.min(activeLevel ?? defaultFreezerLevel(layout), layout.levels - 1);
  const cells = freezerLevelCells(layout, level);
  const query = search.trim().toLowerCase();
  const matches = meal => Boolean(query) && meal.name.toLowerCase().includes(query);
  return (
    <section className="card freezer-location-card" aria-label={layout.name}>
      <div className="freezer-location-header">
        <div className="freezer-location-summary">
          <h2>{layout.name}</h2>
          {layout.preferred === true && <small className="muted">Bevorzugter Gefrierschrank</small>}
          {layout.initialFreezing === true && <small className="muted">Standard zum Einfrieren</small>}
          <p>{layout.compartments.length} Boxen · {layout.compartments.reduce((sum, box) => sum + box.medium + box.small, 0)} Portionen</p>
        </div>
        <button type="button" className="secondary freezer-location-action" disabled={editing}
          aria-label="Konfiguration bearbeiten" title="Konfiguration bearbeiten" onClick={() => {
            setDeleteFeedback('');
            onEdit();
          }}>
          <Pencil size={18} aria-hidden="true"/>
          <span className="freezer-location-action-label">Konfiguration bearbeiten</span>
        </button>
        <button type="button" className="secondary freezer-location-action freezer-location-delete" disabled={editing}
          aria-label="Gefrierschrank löschen" title="Gefrierschrank löschen"
          onClick={() => setDeleteFeedback(onRemove() || '')}>
          <Trash2 size={18} aria-hidden="true"/>
          <span className="freezer-location-action-label">Gefrierschrank löschen</span>
        </button>
        {deleteFeedback && <p className="notice freezer-location-feedback" role="alert">{deleteFeedback}</p>}
      </div>
      <FreezerLevelButtons count={layout.levels} level={level} onChange={setActiveLevel}
        label={`Ebene – ${layout.name}`} suffix={i => query
          ? ` (${layout.compartments.filter(box => box.level === i && box.matches).length} Treffer)` : ''}/>
      <div className="freezer-plan-scroll" role="region" aria-label={`Raster – ${layout.name}`} tabIndex={0}>
        <p className="freezer-plan-edge">Rückseite</p>
        {!cells.some(cell => cell.compartment) && <p className="muted">Keine Boxen auf dieser Ebene.</p>}
        <div className="freezer-plan-grid" style={gridStyle(layout.columns)}>
          {cells.map(({ position, compartment: box }) => !box ? (
            <div key={`gap:${position.row}:${position.column}`} className="freezer-plan-gap" aria-hidden="true"/>
          ) : (
            <section key={box.id} aria-label={`${box.name}, ${box.medium + box.small} Portionen${box.matches ? ', Treffer' : ''}`}
              className="freezer-plan-box" data-freezer-drop-box={box.id}
              data-match={Boolean(box.matches)} data-drop-active={dragTarget === box.id}>
              <div className="freezer-plan-box-heading">
                <b>{box.name}</b>
                <small>{box.medium + box.small} Portionen{box.stock?.length > 0 && ` · ${box.stock.length} ${box.stock.length === 1 ? 'Zutat' : 'Zutaten'}`}</small>
              </div>
              {box.meals.length === 0 && !box.stock?.length ? <p className="muted freezer-plan-empty">Leer</p> :
                <div className="freezer-plan-tiles">
                  {box.stock?.map(product => <FrozenStockTile key={product.id} product={product} matched={matches(product)}/>)}
                  {box.meals.map(meal => <MealTile key={meal.id} meal={meal} url={fileUrls[meal.photoPath]}
                    matches={matches(meal)} disabled={editing} onClick={() => {
                      setDeleteFeedback('');
                      onEditMeal(meal);
                    }}/>)}
                </div>}
            </section>
          ))}
        </div>
        <p className="freezer-plan-edge">Vorderseite</p>
      </div>
    </section>
  );
}

function PortionCounter({ label, value, max, onChange }) {
  return <div role="group" aria-label={label} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
    <span style={{ flex: 1 }}>{label}</span>
    <button type="button" className="secondary" aria-label={`${label} verringern`}
      disabled={value === 0} onClick={() => onChange(value - 1)}>−</button>
    <output aria-label={`${label} Anzahl`} style={{ minWidth: 24, textAlign: 'center' }}>{value}</output>
    <button type="button" className="secondary" aria-label={`${label} erhöhen`}
      disabled={value === max} onClick={() => onChange(value + 1)}>+</button>
    <small className="muted">/ {max}</small>
  </div>;
}

function MoveMealForm({ original, source, initialDestination, layouts, onMove, onTransferPortions, onCancel }) {
  const [assignment, setAssignment] = useState(() => initialDestination ?? { location: source.location, box: source.box });
  const [medium, setMedium] = useState(source.medium);
  const [small, setSmall] = useState(source.small);
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const amount = medium + small;
  const available = source.medium + source.small;
  const changed = mealLocationKey(assignment) !== mealLocationKey(source);
  const requiresTransfer = original.portionLocations !== undefined || amount !== available;
  // The transfer callback is enabled only in environments that can persist
  // split quantities. Other environments retain the whole-meal operation.
  const unavailable = requiresTransfer && !onTransferPortions;
  const canSave = changed && amount > 0 && !unavailable;
  return <form className="form-card card freezer-plan-transfer" aria-label="Gericht verschieben" onSubmit={event => {
    event.preventDefault();
    if (!canSave) return;
    if (onTransferPortions) onTransferPortions(original, source, assignment, { medium, small }, onCancel);
    else onMove(original, assignment, onCancel);
  }}>
    <h2 ref={heading} tabIndex={-1}>{original.name} – Lagerort ändern</h2>
    <div style={{ display: 'grid', gap: 8, maxWidth: 380, marginBottom: 12 }}>
      <p className="muted">Verfügbar an diesem Lagerort: {source.medium} × M · {source.small} × S</p>
      <PortionCounter label="M-Portionen" value={medium} max={source.medium} onChange={setMedium}/>
      <PortionCounter label="S-Portionen" value={small} max={source.small} onChange={setSmall}/>
      <button type="button" className="secondary" onClick={() => { setMedium(source.medium); setSmall(source.small); }}>
        Alle Portionen verschieben
      </button>
      <p aria-live="polite">{available - amount} Portionen verbleiben · {amount} Portionen verschieben</p>
    </div>
    <div className="form-grid">
      <FreezerLocationPicker layouts={layouts} location={assignment.location} box={assignment.box} onChange={setAssignment} visualOnly/>
    </div>
    {unavailable && <p className="notice" role="status">Teilverschiebungen können noch nicht gespeichert werden.</p>}
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
      <button type="submit" className="primary" disabled={!canSave}>Speichern</button>
      <button type="button" className="secondary" onClick={onCancel}>Abbrechen</button>
    </div>
  </form>;
}

export function FreezerLayoutView({ layouts, meals, stock = [], update, setMessage, onMoveMeal, onTransferPortions, fileUrls = {} }) {
  const [editing, setEditing] = useState(null);
  const [moving, setMoving] = useState(null);
  const [search, setSearch] = useState('');
  const [dragTarget, setDragTarget] = useState(null);
  const { freezers, unassigned, unassignedMatches } = groupFreezerMeals(layouts, meals, search, stock);
  const busy = Boolean(editing || moving);

  function save(original, next, onSuccess) {
    try {
      update(data => {
        const current = data.freezerLayouts.find(item => item.id === next.id);
        if (original ? !sameLayout(current, original) : current) {
          throw new Error('Die Konfiguration wurde geändert. Bitte erneut öffnen.');
        }
        if (original) {
          const retained = new Set(next.compartments.map(box => box.id));
          const removed = new Set(original.compartments.filter(box => !retained.has(box.id)).map(box => box.id));
          if (hasOccupiedFreezerCompartment(data.freezerMeals, removed) || hasStockInFreezerBoxes(data.stock ?? [], removed)) {
            throw new Error('Eine belegte Box kann nicht entfernt werden.');
          }
          data.freezerLayouts = data.freezerLayouts.map(item => item.id === next.id ? next : item);
        } else {
          data.freezerLayouts.push(next);
        }
        data.freezerLayouts = saveFreezerPreference(data.freezerLayouts, next);
      }, onSuccess);
    } catch (error) {
      setMessage(error.message);
    }
  }

  function remove(layout) {
    const occupiedMessage = 'Bitte verschiebe zuerst die eingefrorenen Gerichte in einen anderen Gefrierschrank.';
    const stockMessage = 'Bitte verschiebe zuerst die Zutaten im Vorrat in eine andere Box.';
    const containsFood = (item, inventory) => hasOccupiedFreezerCompartment(
      inventory, new Set(item.compartments.map(box => box.id)));
    if (hasStockInFreezerBoxes(stock, new Set(layout.compartments.map(box => box.id)))) return stockMessage;
    if (containsFood(layout, meals)) {
      return occupiedMessage;
    }
    if (!confirm(`„${layout.name}“ löschen?`)) return;
    try {
      update(data => {
        const current = data.freezerLayouts.find(item => item.id === layout.id);
        if (!sameLayout(current, layout)) throw new Error('Die Konfiguration wurde geändert. Bitte erneut öffnen.');
        if (containsFood(current, data.freezerMeals)) {
          throw new Error(occupiedMessage);
        }
        data.freezerLayouts = removeFreezerLayout(data.freezerLayouts, layout.id, data.freezerMeals, data.stock);
      });
    } catch (error) {
      setMessage(error.message);
    }
  }

  function startMove(tile, initialDestination) {
    if (busy) return;
    const original = meals.find(meal => meal.id === tile.id);
    if (!original) return;
    const source = readMealLocations(original).find(location => mealLocationKey(location) === mealLocationKey(tile));
    if (source) setMoving({ original: structuredClone(original), source, initialDestination });
  }

  function dropOnBox(tile, boxId) {
    if (busy) return;
    const currentTile = unassigned.find(item => item.id === tile.id && mealLocationKey(item) === mealLocationKey(tile));
    const layout = layouts.find(item => item.compartments.some(box => box.id === boxId));
    if (!currentTile || !layout) {
      setMessage('Der Lagerort oder das Gericht wurde geändert. Bitte erneut versuchen.');
      return;
    }
    startMove(currentTile, { location: layout.name, box: boxId });
  }

  return <div className="freezer-plan">
    <h2>Lagerorte</h2>
    {moving && <MoveMealForm key={moving.original.id} original={moving.original} source={moving.source} layouts={layouts}
      initialDestination={moving.initialDestination}
      onMove={onMoveMeal} onTransferPortions={onTransferPortions} onCancel={() => setMoving(null)}/>}
    {editing ? <LayoutEditor key={editing.original?.id ?? 'new'} original={editing.original}
      meals={meals} stock={stock} onSave={save} onCancel={() => setEditing(null)}/> :
      <button type="button" className="primary" disabled={busy} onClick={() => setEditing({ original: null })}>Gefrierschrank hinzufügen</button>}
    <label style={{ display: 'block', margin: '12px 0' }}>Gericht oder Zutat nach Lagerort suchen
      <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Gericht suchen…"/>
    </label>
    {!freezers.length && <p className="muted">Noch kein Gefrierschrank konfiguriert.</p>}
    {freezers.map(layout => <FreezerGrid key={layout.id} layout={layout} search={search} editing={busy} fileUrls={fileUrls}
      onEdit={() => setEditing({ original: layouts.find(item => item.id === layout.id) })}
      dragTarget={dragTarget}
      onRemove={() => remove(layouts.find(item => item.id === layout.id))} onEditMeal={startMove}/>)}
    <section className="card freezer-plan-unassigned" aria-label="Nicht zugeordnet">
      <h2>Nicht zugeordnet ({unassigned.length})</h2>
      {unassigned.length > 0 && layouts.some(layout => layout.compartments.length > 0) &&
        <p className="muted">Gerichte auf eine Box ziehen oder antippen, um Portionen zuzuordnen.</p>}
      {unassigned.length === 0 ? <p>Keine Gerichte ohne Box.</p> :
        <div className="freezer-plan-tiles">
          {(search.trim() ? unassignedMatches : unassigned).map(meal => <MealTile key={`${meal.id}:${mealLocationKey(meal)}`} meal={meal}
            url={fileUrls[meal.photoPath]} disabled={busy} matches={Boolean(search.trim())}
            onPointerTarget={setDragTarget} onPointerDrop={boxId => dropOnBox(meal, boxId)}
            onClick={() => startMove(meal)}/>)}
        </div>}
      {search.trim() && unassigned.length > 0 && !unassignedMatches.length && <p>Keine Treffer.</p>}
    </section>
  </div>;
}
