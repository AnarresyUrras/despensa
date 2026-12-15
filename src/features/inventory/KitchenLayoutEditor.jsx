import { useEffect, useRef, useState } from 'react';
import { Plus, Pencil, Trash2, Check, X } from 'lucide-react';
import { KitchenFurnitureDragCanvas } from './KitchenFurnitureDragCanvas.jsx';
import { KitchenColorPalette, KitchenFurnitureCatalog } from './KitchenFurnitureCatalog.jsx';
import { kitchenFurnitureNames, kitchenPresetPlacement } from './kitchenFurniturePresets.js';
import {
  addKitchenFurniture, addKitchenWall, assertKitchenLayout, createKitchenLayout,
  KITCHEN_FURNITURE_TYPES, KITCHEN_STORAGE_TYPES, removeKitchenFurniture,
  removeKitchenWall, updateKitchenFurniture, updateKitchenWall
} from './kitchenLayoutRules.js';

const blankWall = { name: '', width: 24, height: 14 };
const numberValue = value => String(value).trim() === '' ? NaN : Number(value);
const errorLabel = error => {
  if (/Too many/.test(error.message)) return 'Maximal 50 Wände und 200 Möbel pro Wand.';
  if (/overlaps/.test(error.message)) return 'Möbel dürfen sich nicht überlappen.';
  if (/outside|dimensions/.test(error.message)) return 'Ungültige Größe oder Position. Alle Möbel müssen innerhalb der Wand liegen.';
  if (/location|store inventory/.test(error.message)) return 'Bitte einen gültigen Lagerort auswählen.';
  return 'Ungültige Eingabe. Bitte Name, Typ, Farbe und Maße prüfen.';
};

function NumberField({ label, value, onChange, min = 0 }) {
  return <label>{label}<input type="number" step="1" min={min} max="100" required
    value={value} onChange={event => onChange(event.target.value)}/></label>;
}

// Edit a private draft until the owner confirms the save.
export function KitchenLayoutEditor({ initialLayout, categories, onApply, onCancel, persistent = false }) {
  // Seed only a new, unsaved draft; never recreate a previously saved layout.
  const [draft, setDraft] = useState(() => initialLayout
    ? structuredClone(initialLayout)
    : addKitchenWall(createKitchenLayout(), { ...blankWall, name: 'Küchenwand 1' }));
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
    const values = kitchenPresetPlacement(wall, type);
    if (!values) {
      setError('Auf dieser Wand ist kein Platz für weitere Möbel.');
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
      setError(errorLabel(failure));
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
    const failed = () => setError('Küchenlayout konnte nicht gespeichert werden. Dein Entwurf bleibt erhalten.');
    try {
      const result = onApply(assertKitchenLayout(draft));
      if (result && typeof result.then === 'function') {
        setSaving(true);
        result.then(value => { if (value === false) failed(); }, failed).finally(() => setSaving(false));
      } else if (result === false) failed();
    } catch (failure) { setError(errorLabel(failure)); }
  }

  return (
    <section className="card kitchen-layout kitchen-editor" aria-label="Küchenlayout bearbeiten">
      <h2 ref={headingRef} tabIndex={-1}>Küchenlayout bearbeiten</h2>
      <p className="muted">Entwurf – {persistent ? 'Änderungen werden erst beim Speichern übernommen.' : 'Änderungen gelten zunächst nur in dieser Ansicht.'} Produkte und Lagerorte bleiben unverändert.</p>
      <fieldset className="kitchen-editor-body" disabled={saving} aria-busy={saving}>
      <div className="kitchen-wall-selector" role="group" aria-label="Wand im Editor auswählen">
        {draft.walls.map(item => <button key={item.id} type="button" className="secondary" disabled={!!form}
          aria-pressed={wall?.id === item.id} onClick={() => { setWallId(item.id); setSelectedId(null); setError(''); }}>{item.name}</button>)}
      </div>
      <div className="kitchen-editor-actions kitchen-wall-actions">
        <button type="button" className="secondary" disabled={!!form} onClick={() => openForm('wall')}><Plus size={16}/> Wand hinzufügen</button>
        {wall && <>
          <button type="button" className="secondary kitchen-wall-icon" aria-label="Wand bearbeiten" title="Wand bearbeiten" disabled={!!form} onClick={() => openForm('wall', wall)}><Pencil size={18} aria-hidden="true"/> <span className="kitchen-wide-label">Wand bearbeiten</span></button>
          <button type="button" className="secondary kitchen-editor-danger kitchen-wall-icon" aria-label="Wand entfernen" title="Wand entfernen" disabled={!!form}
            onClick={() => modify(() => removeKitchenWall(draft, wall.id))}><Trash2 size={18} aria-hidden="true"/> <span className="kitchen-wide-label">Wand entfernen</span></button>
        </>}
      </div>
      <div className="kitchen-editor-workspace">
        <div className="kitchen-editor-board">
          {wall && <>
            <p><b>{wall.name}</b> · {wall.width} × {wall.height}</p>
            <KitchenFurnitureDragCanvas key={wall.id} layout={draft} wall={wall} categories={categories} disabled={!!form || saving}
              selectedId={selectedId} onSelect={setSelectedId}
              onChange={next => { setDraft(next); setError(''); }}
              onError={failure => setError(failure ? errorLabel(failure) : '')}/>
            <KitchenFurnitureCatalog disabled={!!form || saving} onAdd={insertPreset}/>
          </>}
          {!wall && <p className="muted">Noch keine Wände. Füge eine Wand hinzu, um zu beginnen.</p>}
        </div>
        <section className="kitchen-editor-properties" aria-label="Eigenschaften">
          <h3>Eigenschaften</h3>
          {!form && <p className="muted kitchen-properties-hint">{wall?.furniture.length ? 'Wähle ein Möbel oder bearbeite es über den Stift.' : 'Füge zuerst ein Möbel hinzu.'}</p>}
          {form && <form className="kitchen-editor-form" onSubmit={submit}>
            <h3>{form.kind === 'wall' ? 'Wand konfigurieren' : 'Möbel konfigurieren'}</h3>
            <label>Name<input required value={form.values.name} onChange={event => change('name', event.target.value)}/></label>
            {form.kind === 'furniture' && <>
              <label>Möbeltyp<select value={form.values.type} onChange={event => change('type', event.target.value)}>
                {KITCHEN_FURNITURE_TYPES.map(type => <option key={type} value={type}>{kitchenFurnitureNames[type]}</option>)}
              </select></label>
              <KitchenColorPalette color={form.values.color} onChange={value => change('color', value)}/>
              {KITCHEN_STORAGE_TYPES.includes(form.values.type) && <label>Lagerort zuordnen
                <select value={form.values.locationId ?? ''} onChange={event => change('locationId', event.target.value || null)}>
                  <option value="">Nicht zugeordnet</option>
                  {form.values.locationId && !categories.some(category => category.id === form.values.locationId) &&
                    <option value={form.values.locationId}>Nicht mehr verfügbar</option>}
                  {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
                </select>
              </label>}
              <details className="kitchen-editor-precision">
                <summary>Position und Maße manuell eingeben</summary>
                <div className="kitchen-editor-precision-fields">
                  <NumberField label="Position X" value={form.values.x} onChange={value => change('x', value)}/>
                  <NumberField label="Position Y" value={form.values.y} onChange={value => change('y', value)}/>
                  <NumberField label="Breite" min={1} value={form.values.width} onChange={value => change('width', value)}/>
                  <NumberField label="Höhe" min={1} value={form.values.height} onChange={value => change('height', value)}/>
                </div>
              </details>
            </>}
            {form.kind === 'wall' && <>
              <NumberField label="Breite" min={1} value={form.values.width} onChange={value => change('width', value)}/>
              <NumberField label="Höhe" min={1} value={form.values.height} onChange={value => change('height', value)}/>
            </>}
            <div className="kitchen-editor-actions">
              <button type="submit" className="primary"><Check size={16}/> {form.kind === 'wall' ? 'Wand übernehmen' : 'Möbel übernehmen'}</button>
              <button type="button" className="secondary" onClick={() => { setForm(null); setError(''); }}>Eingabe abbrechen</button>
            </div>
          </form>}
          {wall && (
            <ul className="kitchen-editor-furniture">
              {wall.furniture.map(item => <li key={item.id} data-selected={item.id === selectedId} aria-current={item.id === selectedId ? 'true' : undefined}>
                <span><b>{item.name}</b><small>{kitchenFurnitureNames[item.type]} · {item.width} × {item.height}</small></span>
                <button type="button" className="icon-btn" disabled={!!form} aria-label={`${item.name} bearbeiten`} onClick={() => openForm('furniture', item)}><Pencil size={16}/></button>
                <button type="button" className="icon-btn kitchen-editor-danger" disabled={!!form} aria-label={`${item.name} entfernen`}
                  onClick={() => modify(() => removeKitchenFurniture(draft, wall.id, item.id))}><Trash2 size={16}/></button>
              </li>)}
            </ul>
          )}
        </section>
      </div>
      {error && <p className="kitchen-editor-error" role="alert">{error}</p>}
      <div className="kitchen-editor-actions kitchen-editor-footer">
        <button type="button" className="primary" disabled={!!form} onClick={apply}><Check size={16}/> {persistent ? 'Küchenlayout speichern' : 'Entwurf übernehmen'}</button>
        <button type="button" className="secondary" onClick={onCancel}><X size={16}/> Abbrechen</button>
      </div>
      </fieldset>
    </section>
  );
}
