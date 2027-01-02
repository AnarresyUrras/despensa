import { alphabetical, alphabeticalLabels } from '../../utils/alphabetical.js';
import { useFreezerLocale } from './freezerLocale.js';
import { useState } from 'react';
import { MEAL_LOCATIONS } from '../../constants/locations.js';
import { findFreezerCompartment, freezerLevelCells } from './freezerLayoutRules.js';
import { FreezerLevelButtons } from './FreezerLevelButtons.jsx';

// A compartment ID is the assignment; the location string remains a readable snapshot.
// Browsing a freezer or level never changes the meal until a box is selected.
export function FreezerLocationPicker({ layouts, location, box, onChange, visualOnly = false, allowClear = true, fitWidth = false, t: translator, formats }) {
  const local = useFreezerLocale();
  const t = translator ?? local.t;
  const assignment = findFreezerCompartment(layouts, box);
  const [previewId, setPreviewId] = useState(null);
  const [previewLevel, setPreviewLevel] = useState(null);
  const layout = layouts.find(item => item.id === previewId) ?? assignment?.layout ?? layouts[0];
  const level = Math.min(previewLevel ?? (assignment?.layout.id === layout?.id ? assignment?.compartment.level ?? 0 : 0), (layout?.levels ?? 1) - 1);
  return <>
    {assignment ? <div style={{ gridColumn: '1 / -1' }}>
      <p><b>{t('freezer.location.label')}</b> {assignment.layout.name} · {assignment.compartment.name}</p>
      {allowClear && <button type="button" className="secondary" onClick={() => onChange({ location: assignment.layout.name, box: '' })}>{t('freezer.location.clear')}</button>}
    </div> : visualOnly ? <div style={{ gridColumn: '1 / -1' }}>
      <p><b>{t('freezer.location.label')}</b> {location || t('freezer.location.unassigned')}
        {box && !box.startsWith('freezer-box:') ? ` · ${box}` : ''}</p>
      <p className="muted">{t('freezer.location.noAssignment')}</p>
    </div> : <>
      <label>{t('freezer.form.location')}
        <select value={location ?? ''} onChange={event => onChange({ location: event.target.value, box: box ?? '' })}>
          {alphabeticalLabels(new Set([location ?? '', ...MEAL_LOCATIONS]), local.formats.locale).map(value => <option key={value} value={value}>{value || '–'}</option>)}
        </select>
      </label>
      <label>{t('freezer.form.box')}
        <input value={box ?? ''} onChange={event => onChange({ location: location ?? '', box: event.target.value })} placeholder={t('freezer.form.optional')}/>
      </label>
    </>}
    {visualOnly && !layout && <p className="muted">{t('freezer.location.notConfigured')}</p>}
    {layout && <section aria-label={t('freezer.location.selectBox')} style={{ gridColumn: '1 / -1', border: '1px solid var(--color-control-border)', borderRadius: 8, padding: 12, minWidth: 0 }}>
      <h3>{t('freezer.location.selectBox')}</h3>
      <div role="group" aria-label={t('freezer.location.freezerInPlan')} style={{ margin: '8px 0' }}>
        <span>{t('freezer.location.freezer')}</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {alphabetical(layouts, local.formats.locale).map(item => <button key={item.id} type="button"
            className={item.id === layout.id ? 'primary' : 'secondary'} aria-pressed={item.id === layout.id}
            onClick={() => {
              if (item.id === layout.id) return;
              setPreviewId(item.id);
              setPreviewLevel(assignment?.layout.id === item.id ? assignment.compartment.level : 0);
            }}>{item.name}</button>)}
        </div>
      </div>
      <FreezerLevelButtons count={layout.levels} level={level} onChange={setPreviewLevel} t={t} formats={formats} label={t('freezer.location.levelInPlan')}/>
      <div style={{ overflowX: fitWidth ? 'visible' : 'auto', marginTop: 8 }}>
        <p className="muted">{t('freezer.location.back')}</p>
        {!layout.compartments.some(item => item.level === level) && <p className="muted">{t('freezer.location.noBoxes')}</p>}
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${layout.columns}, minmax(${fitWidth ? '0' : '100px'}, 1fr))`, gap: 8 }}>
          {freezerLevelCells(layout, level).map(({ position, compartment: item }) => item ? <button key={item.id}
            type="button" className={box === item.id ? 'primary' : 'secondary'} aria-pressed={box === item.id}
            style={fitWidth ? { minWidth: 0, overflowWrap: 'anywhere', paddingInline: 4 } : undefined}
            aria-label={t('freezer.location.chooseNamedBox', { name: item.name })} onClick={() => onChange({ location: layout.name, box: item.id })}>
            {item.name}
          </button> : <div key={`gap:${position.row}:${position.column}`} aria-hidden="true"
            style={{ minHeight: 36, borderRadius: 8, border: '1px dashed var(--color-control-border)' }}/>)}
        </div>
        <p className="muted">{t('freezer.location.front')}</p>
      </div>
    </section>}
  </>;
}
