import { alphabetical, alphabeticalLabels } from '../../utils/alphabetical.js';
import { inventoryQuantity, useInventoryLocale } from './inventoryLocale.js';
import { useEffect, useRef, useState } from 'react';
import { Plus, Pencil, Trash2, Check, X } from 'lucide-react';
import { KitchenFurnitureDragCanvas } from './KitchenFurnitureDragCanvas.jsx';
import { KitchenColorPalette, KitchenFurnitureCatalog } from './KitchenFurnitureCatalog.jsx';
import { kitchenPresetPlacement } from './kitchenFurniturePresets.js';
import { kitchenFurnitureName } from './kitchenPresentation.js';
import { furnitureLabel } from './kitchenLocale.js';
import {
  addKitchenFurniture, addKitchenWall, assertKitchenLayout, createKitchenLayout,
  KITCHEN_FURNITURE_TYPES, KITCHEN_STORAGE_TYPES, removeKitchenFurniture,
  removeKitchenWall, updateKitchenFurniture, updateKitchenWall
} from './kitchenLayoutRules.js';

const blankWall = { name: '', width: 24, height: 14 };
const numberValue = value => String(value).trim() === '' ? NaN : Number(value);
const errorLabel = (error, t) => {
  if (/Too many/.test(error.message)) return t('inventory.kitchen.error.maxLayout');
  if (/overlaps/.test(error.message)) return t('inventory.kitchen.error.overlap');
  if (/outside|dimensions/.test(error.message)) return t('inventory.kitchen.error.bounds');
  if (/location|store inventory/.test(error.message)) return t('inventory.kitchen.error.invalidLocation');
  return t('inventory.kitchen.error.invalidInput');
};

function NumberField({ label, value, onChange, min = 0 }) {
  return <label>{label}<input type="number" step="1" min={min} max="100" required
    value={value} onChange={event => onChange(event.target.value)}/></label>;
}

// Edit a private draft until the owner confirms the save.
export function KitchenLayoutEditor({ initialLayout, categories, onApply, onCancel, persistent = false, autoLocations = false }) {
  const { t, formats } = useInventoryLocale();
  // Seed only a new, unsaved draft; never recreate a previously saved layout.
  const [draft, setDraft] = useState(() => initialLayout
    ? structuredClone(initialLayout)
    : addKitchenWall(createKitchenLayout(), { ...blankWall, name: t('inventory.kitchen.defaultWall', { number: 1 }) }));
  const [wallId, setWallId] = useState(null);
  const [form, setForm] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const headingRef = useRef(null);
  useEffect(() => { headingRef.current?.focus(); }, []);
  const wall = draft.walls.find(item => item.id === wallId) ?? draft.walls[0];

  function openForm(kind, item = null) {
    if (kind === 'furniture') setSelectedId(item.id);
    setError('');
    setForm({ kind, id: item?.id ?? null,
      values: { ...(kind === 'wall' ? blankWall : {}), ...(item ?? {}) } });
  }
  function insertPreset(type) {
    if (!wall || form || saving) return;
    const values = kitchenPresetPlacement(wall, type, furnitureLabel(t, type));
    if (!values) {
      setError(t('inventory.kitchen.error.noSpace'));
      return;
    }
    const next = modify(() => addKitchenFurniture(draft, wall.id, values, categories));
    if (next) setSelectedId(next.walls.find(item => item.id === wall.id).furniture.at(-1).id);
  }
  function change(key, value) {
    setForm(previous => ({ ...previous, values: { ...previous.values, [key]: value,
      ...(key === 'type' && !KITCHEN_STORAGE_TYPES.includes(value) ? { locationId: null } : {}) } }));
    setError('');
  }
  function modify(operation) {
    try {
      const next = operation();
      setDraft(next);
      setError('');
      return next;
    } catch (failure) {
      setError(errorLabel(failure, t));
      return null;
    }
  }
  function submit(event) {
    event.preventDefault();
    const values = { ...form.values, width: numberValue(form.values.width), height: numberValue(form.values.height) };
    if (form.kind === 'furniture') {
      values.x = numberValue(values.x);
      values.y = numberValue(values.y);
    }
    const next = modify(() => form.kind === 'wall'
      ? (form.id ? updateKitchenWall(draft, form.id, values) : addKitchenWall(draft, values))
      : updateKitchenFurniture(draft, wall.id, form.id, values, categories));
    if (next) {
      if (form.kind === 'wall') {
        setWallId(form.id ?? next.walls.at(-1).id);
        setSelectedId(null);
      }
      setForm(null);
    }
  }
  function apply() {
    if (saving) return;
    setError('');
    const failed = () => setError(t('inventory.kitchen.error.saveFailed'));
    try {
      const result = onApply(assertKitchenLayout(draft));
      if (result && typeof result.then === 'function') {
        setSaving(true);
        result.then(value => { if (value === false) failed(); }, failed).finally(() => setSaving(false));
      } else if (result === false) failed();
    } catch (failure) { setError(errorLabel(failure, t)); }
  }

  return (
    <section className="card kitchen-layout kitchen-editor" aria-label={t('inventory.kitchen.editLayout')}>
      <h2 ref={headingRef} tabIndex={-1}>{t('inventory.kitchen.editLayout')}</h2>
      <p className="muted">{t(autoLocations && persistent ? 'inventory.kitchen.autoLocationDraft' : persistent ? 'inventory.kitchen.persistentDraft' : 'inventory.kitchen.temporaryDraft')}</p>
      <fieldset className="kitchen-editor-body" disabled={saving} aria-busy={saving}>
      <div className="kitchen-wall-selector" role="group" aria-label={t('inventory.kitchen.editorChooseWall')}>
        {alphabetical(draft.walls, formats.locale).map(item => <button key={item.id} type="button" className="secondary" disabled={!!form}
          aria-pressed={wall?.id === item.id} onClick={() => { setWallId(item.id); setSelectedId(null); setError(''); }}>{item.name}</button>)}
      </div>
      <div className="kitchen-editor-actions kitchen-wall-actions">
        <button type="button" className="secondary" disabled={!!form} onClick={() => openForm('wall')}><Plus size={16}/> {t('inventory.kitchen.addWall')}</button>
        {wall && <>
          <button type="button" className="secondary kitchen-wall-icon" aria-label={t('inventory.kitchen.editWall')} title={t('inventory.kitchen.editWall')} disabled={!!form} onClick={() => openForm('wall', wall)}><Pencil size={18} aria-hidden="true"/> <span className="kitchen-wide-label">{t('inventory.kitchen.editWall')}</span></button>
          <button type="button" className="secondary kitchen-editor-danger kitchen-wall-icon" aria-label={t('inventory.kitchen.removeWall')} title={t('inventory.kitchen.removeWall')} disabled={!!form}
            onClick={() => modify(() => removeKitchenWall(draft, wall.id))}><Trash2 size={18} aria-hidden="true"/> <span className="kitchen-wide-label">{t('inventory.kitchen.removeWall')}</span></button>
        </>}
      </div>
      <div className="kitchen-editor-workspace">
        <div className="kitchen-editor-board">
          {wall && <>
            <p><b>{wall.name}</b> · {inventoryQuantity(formats, wall.width)} × {inventoryQuantity(formats, wall.height)}</p>
            <KitchenFurnitureDragCanvas key={wall.id} layout={draft} wall={wall} categories={categories} disabled={!!form || saving}
              selectedId={selectedId} onSelect={setSelectedId}
              onChange={next => { setDraft(next); setError(''); }}
              onError={failure => setError(failure ? errorLabel(failure, t) : '')}/>
            <KitchenFurnitureCatalog disabled={!!form || saving} onAdd={insertPreset}/>
          </>}
          {!wall && <p className="muted">{t('inventory.kitchen.addFirstWall')}</p>}
        </div>
        <section className="kitchen-editor-properties" aria-label={t('inventory.kitchen.properties')}>
          <h3>{t('inventory.kitchen.properties')}</h3>
          {!form && <p className="muted kitchen-properties-hint">{wall?.furniture.length ? t('inventory.kitchen.chooseFurnitureHint') : t('inventory.kitchen.addFurnitureHint')}</p>}
          {form && <form className="kitchen-editor-form" onSubmit={submit}>
            <h3>{form.kind === 'wall' ? t('inventory.kitchen.configureWall') : t('inventory.kitchen.configureFurniture')}</h3>
            {form.kind === 'furniture' && <p className="kitchen-editor-display-name">{kitchenFurnitureName(wall.name, form.values.name)}</p>}
            <label>{t('inventory.kitchen.name')}<input required value={form.values.name} onChange={event => change('name', event.target.value)}/></label>
            {form.kind === 'furniture' && <>
              <label>{t('inventory.kitchen.furnitureType')}<select value={form.values.type} onChange={event => change('type', event.target.value)}>
                {alphabeticalLabels(KITCHEN_FURNITURE_TYPES, formats.locale, type => furnitureLabel(t, type)).map(type => <option key={type} value={type}>{furnitureLabel(t, type)}</option>)}
              </select></label>
              <KitchenColorPalette color={form.values.color} onChange={value => change('color', value)}/>
              {KITCHEN_STORAGE_TYPES.includes(form.values.type) && <label>{t('inventory.kitchen.assignLocation')}
                <select value={form.values.locationId ?? ''} onChange={event => change('locationId', event.target.value || null)}>
                  <option value="">{t('inventory.kitchen.unassigned')}</option>
                  {form.values.locationId && !categories.some(category => category.id === form.values.locationId) &&
                    <option value={form.values.locationId}>{t('inventory.kitchen.locationUnavailable')}</option>}
                  {alphabetical(categories, formats.locale).map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
                </select>
              </label>}
              <details className="kitchen-editor-precision">
                <summary>{t('inventory.kitchen.manualGeometry')}</summary>
                <div className="kitchen-editor-precision-fields">
                  <NumberField label={t('inventory.kitchen.x')} value={form.values.x} onChange={value => change('x', value)}/>
                  <NumberField label={t('inventory.kitchen.y')} value={form.values.y} onChange={value => change('y', value)}/>
                  <NumberField label={t('inventory.kitchen.width')} min={1} value={form.values.width} onChange={value => change('width', value)}/>
                  <NumberField label={t('inventory.kitchen.height')} min={1} value={form.values.height} onChange={value => change('height', value)}/>
                </div>
              </details>
            </>}
            {form.kind === 'wall' && <>
              <NumberField label={t('inventory.kitchen.width')} min={1} value={form.values.width} onChange={value => change('width', value)}/>
              <NumberField label={t('inventory.kitchen.height')} min={1} value={form.values.height} onChange={value => change('height', value)}/>
            </>}
            <div className="kitchen-editor-actions">
              <button type="submit" className="primary"><Check size={16}/> {form.kind === 'wall' ? t('inventory.kitchen.applyWall') : t('inventory.kitchen.applyFurniture')}</button>
              <button type="button" className="secondary" onClick={() => { setForm(null); setError(''); }}>{t('inventory.kitchen.cancelInput')}</button>
            </div>
          </form>}
          {wall && (
            <ul className="kitchen-editor-furniture">
              {alphabetical(wall.furniture, formats.locale).map(item => <li key={item.id} data-selected={item.id === selectedId} aria-current={item.id === selectedId ? 'true' : undefined}>
                <span><b>{kitchenFurnitureName(wall.name, item.name)}</b><small>{furnitureLabel(t, item.type)} · {inventoryQuantity(formats, item.width)} × {inventoryQuantity(formats, item.height)}</small></span>
                <button type="button" className="icon-btn" disabled={!!form} aria-label={t('inventory.kitchen.editNamed', { name: kitchenFurnitureName(wall.name, item.name) })} onClick={() => openForm('furniture', item)}><Pencil size={16}/></button>
                <button type="button" className="icon-btn kitchen-editor-danger" disabled={!!form} aria-label={t('inventory.kitchen.removeNamed', { name: kitchenFurnitureName(wall.name, item.name) })}
                  onClick={() => modify(() => removeKitchenFurniture(draft, wall.id, item.id))}><Trash2 size={16}/></button>
              </li>)}
            </ul>
          )}
        </section>
      </div>
      {error && <p className="kitchen-editor-error" role="alert">{error}</p>}
      <div className="kitchen-editor-actions kitchen-editor-footer">
        <button type="button" className="primary" disabled={!!form} onClick={apply}><Check size={16}/> {persistent ? t('inventory.kitchen.saveLayout') : t('inventory.kitchen.applyDraft')}</button>
        <button type="button" className="secondary" onClick={onCancel}><X size={16}/> {t('common.actions.cancel')}</button>
      </div>
      </fieldset>
    </section>
  );
}
