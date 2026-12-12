import { X, Plus, Snowflake, FileText, ExternalLink, Minus, Pencil, Trash2 } from 'lucide-react';
import { MEAL_LOCATIONS } from '../../constants/locations.js';
import { MEAL_CATS } from '../../constants/mealPlanning.js';
import { daysSince, fmtDate } from '../../utils/dates.js';
import { ageKey } from '../../utils/expiry.js';
import { AGE_COLOR, badgeStyle } from '../../components/ui/presentation.js';
import { EditForm } from '../../components/ui/EditForm.jsx';
import { IngredientsEditor } from '../recipes/IngredientsEditor.jsx';
import { RecipeEditor } from '../recipes/RecipeEditor.jsx';
import { ActivityView } from '../activity/ActivityView.jsx';
import { FreezerLayoutView } from './FreezerLayoutView.jsx';
import { FreezerLocationPicker } from './FreezerLocationPicker.jsx';
import { freezerLocationLabel } from './freezerLayoutRules.js';

const MEAL_FIELDS = [
  ['name', 'Name des Gerichts', 'text'],
  ['date', 'Zubereitungsdatum', 'date'],
  ['portionsM', 'Portionen M (normal)', 'number'],
  ['portionsS', 'Portionen S (klein)', 'number'],
  ['location', 'Lagerort', 'select', MEAL_LOCATIONS],
  ['box', 'Box', 'text'],
  ['category', 'Kategorie', 'select', ['', ...MEAL_CATS]],
  ['recipeUrl', 'Rezept-Link', 'text'],
  ['recipeText', 'Rezepttext / Notizen', 'textarea']
];

const AGE_LABEL = { old: '> 6 Monate', mid: '> 3 Monate', new: '' };

const chipStyle = on => ({
  padding: '4px 12px',
  borderRadius: 999,
  border: '1px solid #c9ccc2',
  background: on ? '#2f6f4f' : '#fff',
  color: on ? '#fff' : 'inherit',
  cursor: 'pointer',
  fontSize: 13
});

export function FreezerView({
  totalPortions, freezerView, viewControl, showMealForm, setShowMealForm,
  layouts = [], updateLayouts, setMessage, onMoveLayoutMeal, onTransferPortions,
  addMeal, mealForm, setMealForm, mealFileKey, setMealPhotoFile,
  setMealPdfFile, stock, mealIngredients, setMealIngredients, mealPhotoPreview,
  setMealFileKey, mealBusy, meals, searchBox, mealStatus,
  setMealStatus, mealCat, setMealCat, mealSort, setMealSort,
  mealsView, isEditing, cancelEdit, saveMeal, editPhotoFile,
  setEditPhotoFile, editPhotoRemove, setEditPhotoRemove, editPdfFile, setEditPdfFile,
  editPdfRemove, setEditPdfRemove, editIngredients, setEditIngredients, fileUrls,
  openRecipes, setOpenRecipes, plannedByMeal, recookMeal, takeMeal,
  addMealPortion, startEdit, deleteMeal, freezerLog
}) {
  return (
    <>
      <div className="page-title">
        <div>
          <p className="eyebrow">GEFRIERSCHRANK</p>
          <h1>Zubereitete Gerichte</h1>
          <p>
            {totalPortions} Portionen verfügbar ·
            Gefrierschränke und Boxen.
          </p>
        </div>
      </div>

      {viewControl}

      {freezerView === 'layout' && (
        <FreezerLayoutView layouts={layouts} meals={meals} update={updateLayouts} setMessage={setMessage}
          onMoveMeal={onMoveLayoutMeal} onTransferPortions={onTransferPortions} fileUrls={fileUrls}/>
      )}

      {freezerView === 'stock' && (
        <>
          <div style={{ marginBottom: 12 }}>
            <button
              type="button"
              className={showMealForm ? 'secondary' : 'primary'}
              onClick={() => setShowMealForm(v => !v)}
            >
              {showMealForm
                ? <><X size={16}/> Schließen</>
                : <><Plus size={16}/> Zubereitung erfassen</>}
            </button>
          </div>

          {showMealForm && (
          <form className="form-card card" onSubmit={addMeal}>
            <h2><Plus size={18}/> Zubereitung erfassen</h2>

            <div className="form-grid">
              <label>
                Name des Gerichts
                <input
                  required
                  value={mealForm.name}
                  onChange={e =>
                    setMealForm({ ...mealForm, name: e.target.value })
                  }
                  placeholder="z. B. Linseneintopf"
                />
              </label>

              <label>
                Zubereitungsdatum
                <input
                  type="date"
                  value={mealForm.date}
                  onChange={e =>
                    setMealForm({ ...mealForm, date: e.target.value })
                  }
                />
              </label>

              <label>
                Portionen M (normal)
                <input
                  type="number"
                  min="0"
                  value={mealForm.portions}
                  onChange={e =>
                    setMealForm({ ...mealForm, portions: e.target.value })
                  }
                />
              </label>

              <label>
                Portionen S (klein)
                <input
                  type="number"
                  min="0"
                  value={mealForm.portionsS}
                  onChange={e =>
                    setMealForm({ ...mealForm, portionsS: e.target.value })
                  }
                />
              </label>

              <FreezerLocationPicker layouts={layouts} location={mealForm.location} box={mealForm.box}
                onChange={assignment => setMealForm(previous => ({ ...previous, ...assignment }))}/>

              <label>
                Kategorie
                <select
                  value={mealForm.category}
                  onChange={e =>
                    setMealForm({ ...mealForm, category: e.target.value })
                  }
                >
                  <option value="">–</option>
                  {MEAL_CATS.map(c => <option key={c}>{c}</option>)}
                </select>
              </label>

              <label>
                Rezept-Link
                <input
                  value={mealForm.recipeUrl}
                  onChange={e =>
                    setMealForm({ ...mealForm, recipeUrl: e.target.value })
                  }
                  placeholder="Optional, z. B. chefkoch.de/…"
                />
              </label>

              <label>
                Rezepttext / Notizen
                <textarea
                  rows={2}
                  value={mealForm.recipeText}
                  onChange={e =>
                    setMealForm({ ...mealForm, recipeText: e.target.value })
                  }
                  placeholder="Optional"
                />
              </label>

              <label key={'ph' + mealFileKey}>
                Foto der Rezept (optional)
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  capture="environment"
                  onChange={e => setMealPhotoFile(e.target.files?.[0] || null)}
                />
              </label>

              <label key={'pd' + mealFileKey}>
                Rezept als PDF (optional)
                <input
                  type="file"
                  accept="application/pdf"
                  onChange={e => setMealPdfFile(e.target.files?.[0] || null)}
                />
              </label>
            </div>

            <IngredientsEditor
              stock={stock}
              value={mealIngredients}
              onChange={setMealIngredients}
            />

            {mealPhotoPreview && (
              <div style={{ margin: '12px 0' }}>
                <img
                  src={mealPhotoPreview}
                  alt="Vorschau des Rezeptfotos"
                  style={{
                    width: 120, height: 120,
                    objectFit: 'cover', borderRadius: 12
                  }}
                />
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setMealPhotoFile(null);
                    setMealFileKey(k => k + 1);
                  }}
                >
                  Foto entfernen
                </button>
              </div>
            )}

            <button className="primary" disabled={mealBusy}>
              <Plus size={16}/> {mealBusy ? 'Speichern…' : 'Gericht speichern'}
            </button>
          </form>
          )}

          <div className="list-head">
            <h2>Bestand ({meals.length})</h2>
            {searchBox('Gericht suchen…')}
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
            {[
              ['all', 'Alle'],
              ['in', 'Vorrätig'],
              ['empty', `Leer (${meals.filter(m => m.portions <= 0).length})`]
            ].map(([k, label]) => (
              <button
                key={k}
                type="button"
                style={chipStyle(mealStatus === k)}
                onClick={() => setMealStatus(k)}
              >
                {label}
              </button>
            ))}
          </div>

          <div
            style={{
              display: 'flex', gap: 8, flexWrap: 'wrap',
              alignItems: 'center', marginBottom: 12
            }}
          >
            <button
              type="button"
              style={chipStyle(!mealCat)}
              onClick={() => setMealCat('')}
            >
              Alle
            </button>
            {MEAL_CATS.filter(c =>
              meals.some(m => m.category === c)
            ).map(c => (
              <button
                key={c}
                type="button"
                style={chipStyle(mealCat === c)}
                onClick={() => setMealCat(mealCat === c ? '' : c)}
              >
                {c}
              </button>
            ))}

            <select
              value={mealSort}
              onChange={e => setMealSort(e.target.value)}
              style={{ marginLeft: 'auto', width: 'auto' }}
            >
              <option value="age">Älteste zuerst</option>
              <option value="name">Name A–Z</option>
              <option value="cat">Nach Kategorie</option>
            </select>
          </div>

          <p className="muted" style={{ fontSize: 13, margin: '0 0 12px' }}>
            <span style={{ color: AGE_COLOR.new }}>●</span> unter 3 Monate ·{' '}
            <span style={{ color: AGE_COLOR.mid }}>●</span> über 3 Monate ·{' '}
            <span style={{ color: AGE_COLOR.old }}>●</span> über 6 Monate
          </p>

          <div className="meal-grid">
          {mealsView.map(x => {
            if (isEditing(x.id)) {
              return (
                <div key={x.id} style={{ gridColumn: '1 / -1' }}>
                <EditForm
                  key={x.id}
                  fields={MEAL_FIELDS}
                  renderField={(field, values, setValues) => field === 'location'
                    ? x.portionLocations !== undefined
                      ? <p key="location" className="muted">{freezerLocationLabel(layouts, x)}. Änderungen der Lagerorte unter Lagerorte. Neue Portionen werden am ersten Lagerort ergänzt.</p>
                      : <FreezerLocationPicker key="location" layouts={layouts} location={values.location} box={values.box}
                        onChange={assignment => setValues(previous => ({ ...previous, ...assignment }))}/>
                    : field === 'box' ? null : undefined}
                  initial={{ ...x, portionsM: x.portions - (x.small || 0), portionsS: x.small || 0 }}
                  busy={mealBusy}
                  onCancel={cancelEdit}
                  onSave={f => saveMeal(x.id, f)}
                  extra={
                    <RecipeEditor
                      meal={x} stock={stock} editPhotoFile={editPhotoFile}
                      setEditPhotoFile={setEditPhotoFile} editPhotoRemove={editPhotoRemove} setEditPhotoRemove={setEditPhotoRemove}
                      editPdfFile={editPdfFile} setEditPdfFile={setEditPdfFile} editPdfRemove={editPdfRemove}
                      setEditPdfRemove={setEditPdfRemove} editIngredients={editIngredients} setEditIngredients={setEditIngredients}
                    />
                  }
                />
                </div>
              );
            }

            const age = ageKey(x.date);
            const empty = x.portions <= 0;
            const url = fileUrls[x.photoPath];
            const pdf = fileUrls[x.pdfPath];
            const open = openRecipes[x.id];
            const small = Math.min(x.small || 0, x.portions);
            const medium = x.portions - small;

            return (
              <div
                className="meal-card"
                key={x.id}
                style={{ opacity: empty ? 0.75 : 1 }}
              >
                <div className="plan-head">
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span
                      title={empty ? 'leer' : AGE_LABEL[age] || 'frisch'}
                      style={{
                        display: 'inline-block', width: 10, height: 10,
                        borderRadius: '50%',
                        background: empty ? '#bdbdbd' : AGE_COLOR[age]
                      }}
                    />
                    <small title={fmtDate(x.date)}>
                      {empty ? 'zuletzt ' + fmtDate(x.date) : daysSince(x.date) + ' Tage'}
                    </small>
                  </span>
                  {empty && <span style={badgeStyle('warn')}>Leer</span>}
                </div>

                <div className="plan-photo">
                  {url ? (
                    <a href={url} target="_blank" rel="noreferrer" title="Rezeptfoto öffnen" style={{ width: '100%', height: '100%' }}>
                      <img src={url} alt={'Rezept: ' + x.name}/>
                    </a>
                  ) : (
                    <Snowflake size={26}/>
                  )}
                </div>

                <b className="plan-name">{x.name}</b>

                {x.category && (
                  <span style={{ ...badgeStyle('info'), marginLeft: 0, alignSelf: 'flex-start' }}>
                    {x.category}
                  </span>
                )}

                <div>
                  <b style={{ fontSize: 20 }}>{x.portions}</b>{' '}
                  <small>Portionen</small>
                  {small > 0 && (
                    <small style={{ display: 'block', fontWeight: 600 }}>
                      {medium > 0 ? `${medium}× M · ${small}× S` : 'alle S (klein)'}
                    </small>
                  )}
                  {plannedByMeal[x.id] > 0 && (
                    <small style={{ display: 'block' }}>{plannedByMeal[x.id]} geplant</small>
                  )}
                </div>

                <small style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  {x.pdfPath && (
                    pdf
                      ? (
                        <a href={pdf} target="_blank" rel="noreferrer">
                          <FileText size={12}/> PDF
                        </a>
                      )
                      : <span className="muted">PDF lädt…</span>
                  )}
                  {x.recipeUrl && (
                    <a href={x.recipeUrl} target="_blank" rel="noreferrer">
                      <ExternalLink size={12}/> Link
                    </a>
                  )}
                  <button
                    type="button"
                    className="link"
                    onClick={() =>
                      setOpenRecipes(o => ({ ...o, [x.id]: !o[x.id] }))
                    }
                  >
                    {open ? 'Weniger' : 'Details'}
                  </button>
                </small>

                {open && (
                  <div style={{ fontSize: 13 }}>
                    <small style={{ display: 'block' }}>
                      {fmtDate(x.date)} · {freezerLocationLabel(layouts, x)}
                    </small>
                    {x.ingredients?.length > 0 && (
                      <small style={{ display: 'block' }}>
                        Zutaten: {x.ingredients
                          .map(i => i.name + (i.qty > 1 ? ' ×' + i.qty : ''))
                          .join(' · ')}
                      </small>
                    )}
                    {x.recipeText && (
                      <p style={{ whiteSpace: 'pre-wrap', margin: '6px 0 0' }}>
                        {x.recipeText}
                      </p>
                    )}
                  </div>
                )}

                <div className="meal-actions">
                  {empty ? (
                    <button
                      className="primary"
                      title="Gericht erneut zubereitet: Portionen eintragen, Datum = heute"
                      onClick={() => recookMeal(x)}
                    >
                      <Plus size={16}/> Neu gekocht
                    </button>
                  ) : (
                    <>
                      {small > 0 && medium > 0 ? (
                        <>
                          <button title="1 M-Portion entnehmen" onClick={() => takeMeal(x.id, 'M')}>
                            <Minus size={16}/> 1 M entnehmen
                          </button>
                          <button title="1 S-Portion entnehmen" onClick={() => takeMeal(x.id, 'S')}>
                            <Minus size={16}/> 1 S entnehmen
                          </button>
                        </>
                      ) : (
                        <button onClick={() => takeMeal(x.id)}>
                          <Minus size={16}/> 1 entnehmen
                        </button>
                      )}

                      <button title="1 M-Portion hinzufügen" onClick={() => addMealPortion(x.id, 'M')}>
                        <Plus size={16}/> M
                      </button>
                      <button title="1 S-Portion hinzufügen" onClick={() => addMealPortion(x.id, 'S')}>
                        <Plus size={16}/> S
                      </button>
                    </>
                  )}

                  <button title="Bearbeiten" onClick={() => startEdit(x.id)}>
                    <Pencil size={16}/>
                  </button>

                  <button
                    className="danger-icon"
                    title="Gericht löschen"
                    onClick={() => deleteMeal(x)}
                  >
                    <Trash2 size={16}/>
                  </button>
                </div>
              </div>
            );
          })}
          </div>
        </>
      )}

      {freezerView === 'log' && (
        <ActivityView
          entries={freezerLog}
          searchControl={searchBox('Gericht suchen…')}
          empty="Noch keine Bewegungen. Jedes Hinzufügen oder Entnehmen von Portionen wird hier automatisch protokolliert."
        />
      )}
    </>
  );
}
