import { alphabetical } from '../../utils/alphabetical.js';
import { freezerQuantity, useFreezerLocale } from './freezerLocale.js';
import { useEffect, useId, useRef, useState } from 'react';
import { CookingPot, Package, Pencil, Trash2 } from 'lucide-react';
import { freezerStockAmount, freezerStockCountLabel } from './freezerStockPresentation.js';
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
  const { t, formats } = useFreezerLocale();
  const quantity = value => freezerQuantity(formats, value);
  const boxName = number => t('freezer.layout.defaultBoxName', { number });
  const [draft, setDraft] = useState(() => original
    ? structuredClone(original)
    : createFreezerLayout({ name: t('freezer.layout.defaultName'), levels: 1, rows: 1, columns: 1 }, undefined, boxName));
  const [level, setLevel] = useState(0);
  const [showPreferenceHelp, setShowPreferenceHelp] = useState(false);
  const preferenceHelpId = useId();
  const [error, setError] = useState('');
  function resize(field, value) {
    try {
      const next = updateFreezerLayout(draft, { ...draft, [field]: Number(value),
        name: draft.name.trim() || t('freezer.layout.defaultName') }, meals, undefined, stock, boxName);
      setDraft({ ...next, name: draft.name });
      setLevel(Math.min(level, next.levels - 1));
      setError('');
    } catch {
      setError(t('freezer.validation.invalidGrid'));
    }
  }
  function toggleCompartment(position, enabled) {
    try {
      setDraft(setFreezerCompartmentEnabled(draft, position, enabled, meals, undefined, stock, boxName));
      setError('');
    } catch {
      setError(t('freezer.validation.occupiedBox'));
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
      setError(t('freezer.validation.invalidLayout'));
    }
  }
  return (
    <form className="card form-card freezer-plan-editor" onSubmit={submit}>
      <h2>{original ? t('freezer.layout.edit') : t('freezer.layout.create')}</h2>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: '8px 12px' }}>
        <label style={{ flex: '1 1 180px', minWidth: 0 }}>{t('freezer.layout.name')}
          <input required value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })}
            style={{ minHeight: 44, boxSizing: 'border-box', minWidth: 0, width: '100%' }}/>
        </label>
        {Object.entries({ levels: t('freezer.layout.levels'), rows: t('freezer.layout.rows'), columns: t('freezer.layout.columns') }).map(([field, label]) => (
          <div key={field} role="group" aria-label={label}
            style={{ flex: '0 0 auto', display: 'grid', gap: 4 }}>
            <span style={{ fontSize: 12, fontWeight: 600, textAlign: 'center' }}>{label}</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button type="button" className="secondary" aria-label={t('freezer.layout.decrement', { label })}
                style={{ width: 44, minWidth: 44, height: 44, minHeight: 44, padding: 0, justifyContent: 'center' }}
                disabled={draft[field] <= 1} onClick={() => resize(field, draft[field] - 1)}>−</button>
              <output aria-label={t('freezer.layout.countLabel', { label })} style={{ minWidth: 20, textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>{quantity(draft[field])}</output>
              <button type="button" className="secondary" aria-label={t('freezer.layout.increment', { label })}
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
          {t('freezer.layout.preferred')}
        </label>
        <div>
          <button type="button" className="secondary" aria-label={t('freezer.layout.preferredHelp')}
            aria-expanded={showPreferenceHelp} aria-controls={preferenceHelpId}
            onClick={() => setShowPreferenceHelp(value => !value)}
            style={{ borderRadius: '50%', width: 44, height: 44, padding: 0 }}>?</button>
          {showPreferenceHelp && <div id={preferenceHelpId} className="card" role="region"
            aria-label={t('freezer.layout.preferredExplanation')}
            style={{ position: 'absolute', top: '100%', left: 0, zIndex: 5, width: 'min(320px, 100%)', marginTop: 6, boxShadow: '0 4px 16px #0002' }}>
            <p style={{ marginTop: 0 }}>{t('freezer.layout.preferenceHelpBody')}</p>
            <button type="button" className="secondary" onClick={() => setShowPreferenceHelp(false)}>{t('freezer.form.close')}</button>
          </div>}
        </div>
      </div>
      <label style={{ flexDirection: 'row', alignItems: 'center', marginTop: 12 }}>
        <input type="checkbox" checked={draft.initialFreezing === true} style={{ width: 'auto' }}
          onChange={event => setDraft({ ...draft, initialFreezing: event.target.checked })}/>
        {t('freezer.cooking.standard')}
      </label>
      <small className="muted">{t('freezer.layout.standardHelp')}</small>
      <p>{t('freezer.layout.boxCount', { count: quantity(draft.compartments.length) })}</p>
      <FreezerLevelButtons count={draft.levels} level={level} onChange={setLevel} label={t('freezer.layout.previewLevel')}/>
      <div className="freezer-plan-scroll" role="region" aria-label={t('freezer.layout.configurationGrid')} tabIndex={0}>
        <p className="freezer-plan-edge">{t('freezer.location.back')}</p>
        <div className="freezer-plan-grid" style={gridStyle(draft.columns)}>
          {freezerLevelCells(draft, level).map(({ position, compartment: box }) => {
            const coordinate = `${position.row + 1}.${position.column + 1}`;
            const displayed = `${quantity(position.row + 1)}.${quantity(position.column + 1)}`;
            return <div key={`${position.level}:${coordinate}`} className="freezer-plan-editor-cell" data-enabled={Boolean(box)}>
              {box ? <>
                <label>{t('freezer.layout.boxCoordinate', { position: displayed })}
                  <input aria-label={t('freezer.layout.nameBox', { position: displayed })} required value={box.name}
                    onChange={e => setDraft({ ...draft, compartments: draft.compartments.map(item =>
                      item.id === box.id ? { ...item, name: e.target.value } : item
                    ) })}/>
                </label>
                <button type="button" className="secondary" aria-label={t('freezer.layout.removeBoxNamed', { position: displayed })}
                  onClick={() => toggleCompartment(position, false)}>{t('freezer.layout.removeBox')}</button>
              </> : <>
                <span className="muted">{t('freezer.layout.noBox')}</span>
                <button type="button" className="secondary" aria-label={t('freezer.layout.addBoxNamed', { position: displayed })}
                  onClick={() => toggleCompartment(position, true)}>{t('freezer.layout.addBox')}</button>
              </>}
            </div>;
          })}
        </div>
        <p className="freezer-plan-edge">{t('freezer.location.front')}</p>
      </div>
      {error && <p role="alert" className="notice">{error}</p>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="submit" className="primary">{t('common.actions.save')}</button>
        <button type="button" className="secondary" onClick={onCancel}>{t('common.actions.cancel')}</button>
      </div>
    </form>
  );
}

function MealTile({ meal, url, disabled, onClick, onPointerDrop, onPointerTarget, matches = false }) {
  const { t, formats, unifiedPortions } = useFreezerLocale();
  const quantity = value => freezerQuantity(formats, value);
  const small = meal.small ?? 0;
  const description = t(unifiedPortions ? 'freezer.layout.totalTileDescription' : 'freezer.layout.tileDescription', { name: meal.name, portions: quantity(meal.portions), medium: quantity(meal.portions - small), small: quantity(small) });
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
    aria-label={t(unifiedPortions ? 'freezer.layout.totalTileMove' : 'freezer.layout.tileMove', { name: meal.name, portions: quantity(meal.portions), medium: quantity(meal.portions - small), small: quantity(small) })}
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
      <strong className="freezer-plan-tile-count">{t('freezer.item.shortPortionCount', { count: quantity(meal.portions) })}</strong>
    </span>
  </button>;
}

function FrozenStockTile({ product, matched }) {
  const local = useFreezerLocale();
  const { t } = local;
  return <div className="freezer-plan-meal freezer-plan-stock-tile" data-match={matched}>
    <Package className="freezer-plan-tile-icon" size={14} aria-hidden="true"/>
    <span className="freezer-plan-tile-text">
      <span className="freezer-plan-tile-name">{product.name}</span>
      <small>{t('freezer.layout.stockTile', { amount: freezerStockAmount(product, local) })}</small>
    </span>
  </div>;
}

function FreezerGrid({ layout, search, editing, onEdit, onRemove, onEditMeal, dragTarget, fileUrls }) {
  const local = useFreezerLocale();
  const { t, formats } = local;
  const quantity = value => freezerQuantity(formats, value);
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
          {layout.preferred === true && <small className="muted">{t('freezer.layout.preferred')}</small>}
          {layout.initialFreezing === true && <small className="muted">{t('freezer.cooking.standard')}</small>}
          <p>{t('freezer.layout.summary', { boxes: quantity(layout.compartments.length), portions: quantity(layout.compartments.reduce((sum, box) => sum + box.medium + box.small, 0)) })}</p>
        </div>
        <button type="button" className="secondary freezer-location-action" disabled={editing}
          aria-label={t('freezer.layout.editConfiguration')} title={t('freezer.layout.editConfiguration')} onClick={() => {
            setDeleteFeedback('');
            onEdit();
          }}>
          <Pencil size={18} aria-hidden="true"/>
          <span className="freezer-location-action-label">{t('freezer.layout.editConfiguration')}</span>
        </button>
        <button type="button" className="secondary freezer-location-action freezer-location-delete" disabled={editing}
          aria-label={t('freezer.layout.delete')} title={t('freezer.layout.delete')}
          onClick={() => setDeleteFeedback(onRemove() || '')}>
          <Trash2 size={18} aria-hidden="true"/>
          <span className="freezer-location-action-label">{t('freezer.layout.delete')}</span>
        </button>
        {deleteFeedback && <p className="notice freezer-location-feedback" role="alert">{deleteFeedback}</p>}
      </div>
      <FreezerLevelButtons count={layout.levels} level={level} onChange={setActiveLevel}
        label={t('freezer.layout.levelNamed', { name: layout.name })} suffix={i => query
          ? ' ' + t('freezer.layout.matchesSuffix', { count: quantity(layout.compartments.filter(box => box.level === i && box.matches).length) }) : ''}/>
      <div className="freezer-plan-scroll" role="region" aria-label={t('freezer.layout.gridNamed', { name: layout.name })} tabIndex={0}>
        <p className="freezer-plan-edge">{t('freezer.location.back')}</p>
        {!cells.some(cell => cell.compartment) && <p className="muted">{t('freezer.location.noBoxes')}</p>}
        <div className="freezer-plan-grid" style={gridStyle(layout.columns)}>
          {cells.map(({ position, compartment: box }) => !box ? (
            <div key={`gap:${position.row}:${position.column}`} className="freezer-plan-gap" aria-hidden="true"/>
          ) : (
            <section key={box.id} aria-label={t(box.matches ? 'freezer.layout.boxWithMatch' : 'freezer.layout.boxSummary', { name: box.name, count: quantity(box.medium + box.small) })}
              className="freezer-plan-box" data-freezer-drop-box={box.id}
              data-match={Boolean(box.matches)} data-drop-active={dragTarget === box.id}>
              <div className="freezer-plan-box-heading">
                <b>{box.name}</b>
                <small>{t('freezer.item.portionCount', { count: quantity(box.medium + box.small) })}{box.stock?.length > 0 && ' · ' + freezerStockCountLabel(box.stock.length, local)}</small>
              </div>
              {box.meals.length === 0 && !box.stock?.length ? <p className="muted freezer-plan-empty">{t('freezer.item.empty')}</p> :
                <div className="freezer-plan-tiles">
                  {alphabetical(box.stock ?? [], local.formats.locale).map(product => <FrozenStockTile key={product.id} product={product} matched={matches(product)}/>)}
                  {alphabetical(box.meals, local.formats.locale).map(meal => <MealTile key={meal.id} meal={meal} url={fileUrls[meal.photoPath]}
                    matches={matches(meal)} disabled={editing} onClick={() => {
                      setDeleteFeedback('');
                      onEditMeal(meal);
                    }}/>)}
                </div>}
            </section>
          ))}
        </div>
        <p className="freezer-plan-edge">{t('freezer.location.front')}</p>
      </div>
    </section>
  );
}

function PortionCounter({ label, value, max, onChange }) {
  const { t, formats } = useFreezerLocale();
  const quantity = value => freezerQuantity(formats, value);
  return <div role="group" aria-label={label} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
    <span style={{ flex: 1 }}>{label}</span>
    <button type="button" className="secondary" aria-label={t('freezer.layout.decrement', { label })}
      disabled={value === 0} onClick={() => onChange(value - 1)}>−</button>
    <output aria-label={t('freezer.layout.countLabel', { label })} style={{ minWidth: 24, textAlign: 'center' }}>{quantity(value)}</output>
    <button type="button" className="secondary" aria-label={t('freezer.layout.increment', { label })}
      disabled={value === max} onClick={() => onChange(value + 1)}>+</button>
    <small className="muted">/ {quantity(max)}</small>
  </div>;
}

function MoveMealForm({ original, source, initialDestination, layouts, onMove, onTransferPortions, onCancel }) {
  const { t, formats, unifiedPortions } = useFreezerLocale();
  const quantity = value => freezerQuantity(formats, value);
  const [assignment, setAssignment] = useState(() => initialDestination ?? { location: source.location, box: source.box });
  const [medium, setMedium] = useState(source.medium);
  const [small, setSmall] = useState(source.small);
  const [total, setTotal] = useState(source.medium + source.small);
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const amount = unifiedPortions ? total : medium + small;
  const available = source.medium + source.small;
  const changed = mealLocationKey(assignment) !== mealLocationKey(source);
  const requiresTransfer = original.portionLocations !== undefined || amount !== available;
  // The transfer callback is enabled only in environments that can persist
  // split quantities. Other environments retain the whole-meal operation.
  const unavailable = requiresTransfer && !onTransferPortions;
  const canSave = changed && amount > 0 && !unavailable;
  return <form className="form-card card freezer-plan-transfer" aria-label={t('freezer.layout.moveMeal')} onSubmit={event => {
    event.preventDefault();
    if (!canSave) return;
    if (onTransferPortions) onTransferPortions(original, source, assignment, unifiedPortions ? { total } : { medium, small }, onCancel);
    else onMove(original, assignment, onCancel);
  }}>
    <h2 ref={heading} tabIndex={-1}>{t('freezer.layout.moveNamed', { name: original.name })}</h2>
    <div style={{ display: 'grid', gap: 8, maxWidth: 380, marginBottom: 12 }}>
      {unifiedPortions ? <>
        <p className="muted">{t('freezer.layout.moveAvailableTotal', { count: quantity(available) })}</p>
        <PortionCounter label={t('freezer.form.total')} value={total} max={available} onChange={setTotal}/>
      </> : <>
      <p className="muted">{t('freezer.layout.moveAvailable', { medium: quantity(source.medium), small: quantity(source.small) })}</p>
      <PortionCounter label={t('freezer.layout.moveMedium')} value={medium} max={source.medium} onChange={setMedium}/>
      <PortionCounter label={t('freezer.layout.moveSmall')} value={small} max={source.small} onChange={setSmall}/>
      </>}
      <button type="button" className="secondary" onClick={() => { setMedium(source.medium); setSmall(source.small); setTotal(available); }}>
        {t('freezer.layout.moveAll')}
      </button>
      <p aria-live="polite">{t('freezer.layout.moveSummary', { remaining: quantity(available - amount), amount: quantity(amount) })}</p>
    </div>
    <div className="form-grid">
      <FreezerLocationPicker layouts={layouts} location={assignment.location} box={assignment.box} onChange={setAssignment} visualOnly/>
    </div>
    {unavailable && <p className="notice" role="status">{t('freezer.layout.moveUnavailable')}</p>}
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
      <button type="submit" className="primary" disabled={!canSave}>{t('common.actions.save')}</button>
      <button type="button" className="secondary" onClick={onCancel}>{t('common.actions.cancel')}</button>
    </div>
  </form>;
}

export function FreezerLayoutView({ layouts, meals, stock = [], update, onMutateLayout, setMessage, onMoveMeal, onTransferPortions, fileUrls = {} }) {
  const { t, formats } = useFreezerLocale();
  const quantity = value => freezerQuantity(formats, value);
  const [editing, setEditing] = useState(null);
  const [moving, setMoving] = useState(null);
  const [search, setSearch] = useState('');
  const [dragTarget, setDragTarget] = useState(null);
  const { freezers, unassigned, unassignedMatches } = groupFreezerMeals(layouts, meals, search, stock);
  const busy = Boolean(editing || moving);

  function save(original, next, onSuccess) {
    try {
      if (onMutateLayout) {
        return onMutateLayout({ id: next.id, next, expectedLayouts: editing.expectedLayouts }, onSuccess);
      }
      update(data => {
        const current = data.freezerLayouts.find(item => item.id === next.id);
        if (original ? !sameLayout(current, original) : current) {
          throw new Error(t('freezer.validation.changed'));
        }
        if (original) {
          const retained = new Set(next.compartments.map(box => box.id));
          const removed = new Set(original.compartments.filter(box => !retained.has(box.id)).map(box => box.id));
          if (hasOccupiedFreezerCompartment(data.freezerMeals, removed) || hasStockInFreezerBoxes(data.stock ?? [], removed)) {
            throw new Error(t('freezer.validation.removeOccupied'));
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
    const occupiedMessage = t('freezer.validation.stillHasMeals');
    const stockMessage = t('freezer.validation.stillHasIngredients');
    const containsFood = (item, inventory) => hasOccupiedFreezerCompartment(
      inventory, new Set(item.compartments.map(box => box.id)));
    if (hasStockInFreezerBoxes(stock, new Set(layout.compartments.map(box => box.id)))) return stockMessage;
    if (containsFood(layout, meals)) {
      return occupiedMessage;
    }
    if (!confirm(t('freezer.layout.confirmDelete', { name: layout.name }))) return;
    try {
      if (onMutateLayout) {
        return onMutateLayout({ id: layout.id, next: null, expectedLayouts: structuredClone(layouts) });
      }
      update(data => {
        const current = data.freezerLayouts.find(item => item.id === layout.id);
        if (!sameLayout(current, layout)) throw new Error(t('freezer.validation.changed'));
        if (containsFood(current, data.freezerMeals)) {
          throw new Error(occupiedMessage);
        }
        data.freezerLayouts = removeFreezerLayout(data.freezerLayouts, layout.id, data.freezerMeals, data.stock);
      });
    } catch (error) {
      setMessage(error.message);
    }
  }

  function startEdit(original) {
    setEditing({ original, expectedLayouts: onMutateLayout ? structuredClone(layouts) : undefined });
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
      setMessage(t('freezer.validation.moveChanged'));
      return;
    }
    startMove(currentTile, { location: layout.name, box: boxId });
  }

  return <div className="freezer-plan">
    <h2>{t('freezer.layout.locations')}</h2>
    {moving && <MoveMealForm key={moving.original.id} original={moving.original} source={moving.source} layouts={layouts}
      initialDestination={moving.initialDestination}
      onMove={onMoveMeal} onTransferPortions={onTransferPortions} onCancel={() => setMoving(null)}/>}
    {editing ? <LayoutEditor key={editing.original?.id ?? 'new'} original={editing.original}
      meals={meals} stock={stock} onSave={save} onCancel={() => setEditing(null)}/> :
      <button type="button" className="primary" disabled={busy} onClick={() => startEdit(null)}>{t('freezer.layout.create')}</button>}
    <label style={{ display: 'block', margin: '12px 0' }}>{t('freezer.layout.searchLocation')}
      <input value={search} onChange={e => setSearch(e.target.value)} placeholder={t('freezer.filter.searchMeal')}/>
    </label>
    {!freezers.length && <p className="muted">{t('freezer.location.notConfigured')}</p>}
    {alphabetical(freezers, formats.locale).map(layout => <FreezerGrid key={layout.id} layout={layout} search={search} editing={busy} fileUrls={fileUrls}
      onEdit={() => startEdit(layouts.find(item => item.id === layout.id))}
      dragTarget={dragTarget}
      onRemove={() => remove(layouts.find(item => item.id === layout.id))} onEditMeal={startMove}/>)}
    <section className="card freezer-plan-unassigned" aria-label={t('freezer.location.unassigned')}>
      <h2>{t('freezer.layout.unassignedCount', { count: quantity(unassigned.length) })}</h2>
      {unassigned.length > 0 && layouts.some(layout => layout.compartments.length > 0) &&
        <p className="muted">{t('freezer.layout.assignHint')}</p>}
      {unassigned.length === 0 ? <p>{t('freezer.layout.noneUnassigned')}</p> :
        <div className="freezer-plan-tiles">
          {alphabetical(search.trim() ? unassignedMatches : unassigned, formats.locale).map(meal => <MealTile key={`${meal.id}:${mealLocationKey(meal)}`} meal={meal}
            url={fileUrls[meal.photoPath]} disabled={busy} matches={Boolean(search.trim())}
            onPointerTarget={setDragTarget} onPointerDrop={boxId => dropOnBox(meal, boxId)}
            onClick={() => startMove(meal)}/>)}
        </div>}
      {search.trim() && unassigned.length > 0 && !unassignedMatches.length && <p>{t('freezer.layout.noMatches')}</p>}
    </section>
  </div>;
}
