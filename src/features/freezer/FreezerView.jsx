import { useState } from 'react';
import { X, Plus, CookingPot, Ellipsis, FileText, ExternalLink, Minus, Pencil, Trash2 } from 'lucide-react';
import { MEAL_LOCATIONS } from '../../constants/locations.js';
import { MEAL_CATS } from '../../constants/mealPlanning.js';
import { daysSince, fmtDate } from '../../utils/dates.js';
import { ageKey } from '../../utils/expiry.js';
import { AGE_COLOR, badgeStyle } from '../../components/ui/presentation.js';
import { EditForm } from '../../components/ui/EditForm.jsx';
import { FormField } from '../../components/ui/FormField.jsx';
import { FREEZER_INGREDIENT, FREEZER_MEAL, isFreezerIngredient } from '../../domain/freezerItemType.js';
import { IngredientsEditor } from '../recipes/IngredientsEditor.jsx';
import { RecipeEditor } from '../recipes/RecipeEditor.jsx';
import { StructuredRecipeEditor } from '../recipes/StructuredRecipeEditor.jsx';
import { createRecipeDetailsDraft } from '../recipes/recipeDetails.js';
import { ActivityView } from '../activity/ActivityView.jsx';
import { FreezerLayoutView } from './FreezerLayoutView.jsx';
import { FreezerLocationPicker } from './FreezerLocationPicker.jsx';
import { freezerLocationLabel } from './freezerLayoutRules.js';
import { FreezerInventoryBoard } from './FreezerInventoryBoard.jsx';
import { FreezerInventoryFilters } from './FreezerInventoryFilters.jsx';
import { resolveFreezerInventoryLocation } from './freezerInventoryProjection.js';
import { selectFreezerInventoryStock } from './freezerStockPresentation.js';
import './freezerInventory.css';

const MEAL_FIELDS = [
  ['name', 'Name des Gerichts', 'text'],
  ['freezerItemType'],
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

function FreezerItemTypeSelect({ value, onChange }) {
  return (
    <FormField as="select" label="Eintrag in TK" value={value || FREEZER_MEAL}
      hint="Nur fertige Gerichte zählen als Essensportionen in der Übersicht."
      onChange={event => onChange(event.target.value)}>
      <option value={FREEZER_MEAL}>Fertiges Gericht</option>
      <option value={FREEZER_INGREDIENT}>Zutat</option>
    </FormField>
  );
}

export function FreezerView({
  totalPortions, freezerView, viewControl, showMealForm, setShowMealForm,
  layouts = [], updateLayouts, setMessage, onMoveLayoutMeal, onTransferPortions,
  addMeal, mealForm, setMealForm, mealFileKey, setMealPhotoFile,
  setMealPdfFile, stock, stockForFreezerPlan = [], mealIngredients, setMealIngredients, mealPhotoPreview,
  setMealFileKey, mealBusy, meals, searchBox, searchQuery = '', mealStatus,
  setMealStatus, mealCat, setMealCat, mealSort, setMealSort,
  mealsView, isEditing, cancelEdit, saveMeal, editPhotoFile,
  setEditPhotoFile, editPhotoRemove, setEditPhotoRemove, editPdfFile, setEditPdfFile,
  editPdfRemove, setEditPdfRemove, editIngredients, setEditIngredients, fileUrls,
  openRecipes, setOpenRecipes, plannedByMeal, recookMeal, takeMeal,
  addMealPortion, startEdit, deleteMeal, freezerLog, structuredRecipeEditing = false, canEditFreezerType = true, onStartCooking, cookingModeDisabled
}) {
  const [locationFilter, setLocationFilter] = useState('all');
  const selectedLocation = resolveFreezerInventoryLocation(layouts, locationFilter);
  const activeSearch = searchQuery.trim();
  const assignedStock = stockForFreezerPlan.filter(item => item.freezerBoxId);
  const visibleStock = selectFreezerInventoryStock(assignedStock, { search: activeSearch, status: mealStatus, category: mealCat, sort: mealSort });
  const filterKey = JSON.stringify([selectedLocation, mealStatus, mealCat, activeSearch]);
  return (
    <div className="freezer-page">
      <div className="page-title freezer-page-title">
        <div>
          <p className="eyebrow">GEFRIERSCHRANK</p>
          <h1>Gefrierbestand</h1>
          <p>{totalPortions} Portionen fertiger Gerichte</p>
        </div>
        {freezerView === 'stock' && <button type="button"
          className={`${showMealForm ? 'secondary' : 'primary'} freezer-add-meal`}
          aria-label={showMealForm ? 'Schließen' : 'Zubereitung erfassen'}
          aria-expanded={showMealForm} title={showMealForm ? 'Schließen' : 'Zubereitung erfassen'}
          onClick={() => setShowMealForm(value => !value)}>
          {showMealForm ? <X size={20} aria-hidden="true"/> : <Plus size={20} aria-hidden="true"/>}
          <span className="freezer-add-label">{showMealForm ? 'Schließen' : 'Zubereitung erfassen'}</span>
        </button>}
      </div>

      <div className="freezer-view-navigation">{viewControl}</div>

      {freezerView === 'layout' && (
        <FreezerLayoutView layouts={layouts} meals={meals} stock={stockForFreezerPlan} update={updateLayouts} setMessage={setMessage}
          onMoveMeal={onMoveLayoutMeal} onTransferPortions={onTransferPortions} fileUrls={fileUrls}/>
      )}

      {freezerView === 'stock' && (
        <>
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

              {canEditFreezerType && <FreezerItemTypeSelect value={mealForm.freezerItemType}
                onChange={freezerItemType => setMealForm(previous => ({ ...previous, freezerItemType }))}/>}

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

            {!isFreezerIngredient(mealForm) && structuredRecipeEditing && <StructuredRecipeEditor stock={stock} meals={meals}
              value={mealForm.recipeDetails ?? createRecipeDetailsDraft()}
              onChange={recipeDetails => setMealForm(previous => ({ ...previous, recipeDetails }))}/>}

            {!isFreezerIngredient(mealForm) && <IngredientsEditor
              stock={stock}
              value={mealIngredients}
              onChange={setMealIngredients}
            />}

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
              <Plus size={16}/> {mealBusy ? 'Speichern…' : isFreezerIngredient(mealForm) ? 'Zutat speichern' : 'Gericht speichern'}
            </button>
          </form>
          )}

          <FreezerInventoryFilters meals={meals} stock={assignedStock} layouts={layouts}
            searchControl={searchBox(assignedStock.length ? 'Gericht oder Zutat suchen…' : 'Gericht suchen…')}
            mealStatus={mealStatus} setMealStatus={setMealStatus} mealCat={mealCat} setMealCat={setMealCat}
            mealSort={mealSort} setMealSort={setMealSort} location={selectedLocation} setLocation={setLocationFilter}/>

          <FreezerInventoryBoard layouts={layouts} meals={mealsView} stock={visibleStock} isEditing={isEditing}
            location={selectedLocation} filterKey={filterKey}
            revealMatches={selectedLocation !== 'all' || mealStatus !== 'all' || Boolean(mealCat) || Boolean(activeSearch)}
            renderMeal={(entry, columnId) => {
            const x = entry.meal;
            if (isEditing(x.id)) {
              return (
                <div key={x.id} className="freezer-meal-editor">
                <EditForm
                  key={x.id}
                  fields={[
                    ...MEAL_FIELDS.filter(([key]) => canEditFreezerType || key !== 'freezerItemType'),
                    ...(structuredRecipeEditing ? [['recipeDetails']] : [])
                  ]}
                  renderField={(field, values, setValues) => field === 'freezerItemType'
                    ? <FreezerItemTypeSelect key="freezerItemType" value={values.freezerItemType}
                      onChange={freezerItemType => setValues(previous => ({ ...previous, freezerItemType }))}/>
                    : field === 'recipeDetails'
                    ? <StructuredRecipeEditor stock={stock} meals={meals} key="recipeDetails" value={values.recipeDetails}
                      onChange={recipeDetails => setValues(previous => ({ ...previous, recipeDetails }))}/>
                    : field === 'location'
                    ? x.portionLocations !== undefined
                      ? <p key="location" className="muted">{freezerLocationLabel(layouts, x)}. Änderungen der Lagerorte unter Lagerorte. Neue Portionen werden am ersten Lagerort ergänzt.</p>
                      : <FreezerLocationPicker key="location" layouts={layouts} location={values.location} box={values.box}
                        onChange={assignment => setValues(previous => ({ ...previous, ...assignment }))}/>
                    : field === 'box' ? null : undefined}
                  initial={{ ...x, portionsM: x.portions - (x.small || 0), portionsS: x.small || 0,
                    recipeDetails: createRecipeDetailsDraft(x) }}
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
            const detailKey = JSON.stringify([columnId, x.id]);
            const open = Boolean(openRecipes[detailKey]);
            const panelId = `freezer-details-${encodeURIComponent(detailKey)}`;
            // Visible quantities belong to this column. Existing action handlers
            // retain the whole recipe and the established deduction priority.
            const small = Math.min(x.small || 0, x.portions);
            const medium = x.portions - small;
            const allocatedMedium = entry.portions - entry.small;

            return (
              <div
                className="meal-card freezer-compact-meal"
                data-freezer-meal-id={x.id}
                key={x.id}
                style={{ opacity: empty ? 0.75 : 1 }}
              >
                <div className="freezer-compact-name">
                  {url ? (
                    <a className="freezer-compact-photo" href={url} target="_blank" rel="noreferrer" title="Rezeptfoto öffnen">
                      <img src={url} alt={'Rezept: ' + x.name}/>
                    </a>
                  ) : <CookingPot size={16} className="freezer-compact-placeholder" aria-hidden="true"/>}
                  <b className="plan-name">{x.name}</b>
                  {isFreezerIngredient(x) && <small className="freezer-item-type" style={badgeStyle('info')}>Zutat</small>}
                </div>
                <div className="freezer-compact-summary">
                  <div className="freezer-compact-portions">
                    <b>{entry.portions}</b>{' '}<small className="freezer-portion-label">Portionen</small><small className="freezer-portion-short" aria-hidden="true">P.</small>
                    {entry.small > 0 && <small className="freezer-compact-sizes">
                      {allocatedMedium > 0 ? `${allocatedMedium}× M · ${entry.small}× S` : 'alle S (klein)'}
                    </small>}
                    {plannedByMeal[x.id] > 0 && <small className="freezer-compact-sizes">
                      {plannedByMeal[x.id]} geplant{x.portionLocations !== undefined ? ' (gesamt)' : ''}
                    </small>}
                  </div>
                  <button type="button" className="secondary freezer-compact-disclosure" title="Details"
                    aria-label={`Details: ${x.name}`} aria-expanded={open} aria-controls={panelId}
                    onClick={() => setOpenRecipes(o => ({ ...o, [detailKey]: !o[detailKey] }))}>
                    <Ellipsis size={20} aria-hidden="true"/>
                  </button>
                </div>
                {empty && <span className="freezer-empty-label" style={badgeStyle('warn')}>Leer</span>}
                <div id={panelId} className="freezer-compact-expanded" hidden={!open}>
                  {open && <>
                    <div className="freezer-compact-details">
                      <div className="plan-head">
                        <span title={empty ? 'leer' : AGE_LABEL[age] || 'frisch'}
                          className="freezer-age-indicator" style={{ background: empty ? 'var(--color-muted)' : AGE_COLOR[age] }}/>
                        <small title={fmtDate(x.date)}>{empty ? 'zuletzt ' + fmtDate(x.date) : daysSince(x.date) + ' Tage'}</small>
                      </div>
                      {x.category && <small>{x.category}</small>}
                      <small className="freezer-compact-links">
                        {x.pdfPath && (pdf
                          ? <a href={pdf} target="_blank" rel="noreferrer"><FileText size={12}/> PDF</a>
                          : <span className="muted">PDF lädt…</span>)}
                        {x.recipeUrl && <a href={x.recipeUrl} target="_blank" rel="noreferrer"><ExternalLink size={12}/> Link</a>}
                      </small>
                    </div>
                    <div className="freezer-compact-recipe-details">
                      <small style={{ display: 'block' }}>
                        {fmtDate(x.date)} · {entry.locations.length > 0
                          ? entry.locations.map(location => {
                              const label = freezerLocationLabel(layouts, location) || 'Nicht zugeordnet';
                              return x.portionLocations !== undefined
                                ? `${label} (${location.medium + location.small} P.)` : label;
                            }).join(' / ')
                          : freezerLocationLabel(layouts, x)}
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

                    {x.portionLocations !== undefined && <small className="muted freezer-whole-meal-note">
                      Aktionen: gesamtes Gericht ({x.portions} Portionen). Entnahme nach Lagerort-Priorität.
                    </small>}
                    <div className="meal-actions">
                      {onStartCooking && !isFreezerIngredient(x) && (
                        <button type="button" className="primary" id={'cooking-recipe-' + x.id}
                          disabled={cookingModeDisabled} onClick={event => onStartCooking(x.id, event.currentTarget.id)}>
                          Kochmodus starten
                        </button>
                      )}
                      {empty && !isFreezerIngredient(x) ? (
                        <button
                          type="button" className="primary"
                          title="Gericht erneut zubereitet: Portionen eintragen, Datum = heute"
                          onClick={() => recookMeal(x)}
                        >
                          <Plus size={16}/> Neu gekocht
                        </button>
                      ) : (
                        <>
                          {small > 0 && medium > 0 ? (
                            <>
                              <button type="button" title="1 M-Portion entnehmen" onClick={() => takeMeal(x.id, 'M')}>
                                <Minus size={16}/> 1 M entnehmen
                              </button>
                              <button type="button" title="1 S-Portion entnehmen" onClick={() => takeMeal(x.id, 'S')}>
                                <Minus size={16}/> 1 S entnehmen
                              </button>
                            </>
                          ) : (
                            <button type="button" onClick={() => takeMeal(x.id)}>
                              <Minus size={16}/> 1 entnehmen
                            </button>
                          )}

                          <button type="button" title="1 M-Portion hinzufügen" onClick={() => addMealPortion(x.id, 'M')}>
                            <Plus size={16}/> M
                          </button>
                          <button type="button" title="1 S-Portion hinzufügen" onClick={() => addMealPortion(x.id, 'S')}>
                            <Plus size={16}/> S
                          </button>
                        </>
                      )}

                      <button type="button" title="Bearbeiten" onClick={() => startEdit(x.id)}>
                        <Pencil size={16} aria-hidden="true"/> Bearbeiten
                      </button>

                      <button
                        type="button" className="danger-icon"
                        title="Gericht löschen"
                        onClick={() => deleteMeal(x)}
                      >
                        <Trash2 size={16} aria-hidden="true"/> Löschen
                      </button>
                    </div>
                  </>}
                </div>
              </div>
            );
          }}/>
        </>
      )}

      {freezerView === 'log' && (
        <ActivityView
          entries={freezerLog}
          searchControl={searchBox('Gericht suchen…')}
          empty="Noch keine Bewegungen. Jedes Hinzufügen oder Entnehmen von Portionen wird hier automatisch protokolliert."
        />
      )}
    </div>
  );
}
