import { useAppLocale } from '../../i18n/appLocale.js';
import { FreezerLocale, freezerQuantity, useFreezerLocale } from './freezerLocale.js';
import { useState } from 'react';
import { X, Plus, CookingPot, Ellipsis, FileText, ExternalLink, Minus, Pencil, Trash2 } from 'lucide-react';
import { MEAL_LOCATIONS } from '../../constants/locations.js';
import { MEAL_CATS } from '../../constants/mealPlanning.js';
import { daysSince } from '../../utils/dates.js';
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

const mealFields = (t, unified) => [
  ['name', t('freezer.form.name'), 'text'],
  ['freezerItemType'],
  ['date', t('freezer.form.date'), 'date'],
  ...(unified ? [['portions', t('freezer.form.total'), 'number']] : [
    ['portionsM', t('freezer.form.medium'), 'number'],
    ['portionsS', t('freezer.form.small'), 'number']
  ]),
  ['location', t('freezer.form.location'), 'select', MEAL_LOCATIONS],
  ['box', t('freezer.form.box'), 'text'],
  ['category', t('freezer.form.category'), 'select', ['', ...MEAL_CATS]],
  ['recipeUrl', t('freezer.form.recipeLink'), 'text'],
  ['recipeText', t('freezer.form.recipeText'), 'textarea']
];

const ageKeys = { old: 'freezer.age.old', mid: 'freezer.age.mid', new: 'freezer.age.fresh' };

function FreezerItemTypeSelect({ value, onChange }) {
  const { t } = useFreezerLocale();
  return (
    <FormField as="select" label={t('freezer.form.itemType')} value={value || FREEZER_MEAL}
      hint={t('freezer.form.itemTypeHint')}
      onChange={event => onChange(event.target.value)}>
      <option value={FREEZER_MEAL}>{t('freezer.item.meal')}</option>
      <option value={FREEZER_INGREDIENT}>{t('freezer.item.ingredient')}</option>
    </FormField>
  );
}

export function FreezerView({ t: translator, formats: formatters, unifiedPortions = false, ...props }) {
  const { t, formats } = useAppLocale(translator, formatters);
  return <FreezerLocale.Provider value={{ t, formats, unifiedPortions }}><FreezerContents {...props}/></FreezerLocale.Provider>;
}

function FreezerContents({
  totalPortions, freezerView, viewControl, showMealForm, setShowMealForm,
  layouts = [], updateLayouts, onMutateLayout, setMessage, onMoveLayoutMeal, onTransferPortions,
  addMeal, mealForm, setMealForm, mealFileKey, setMealPhotoFile,
  setMealPdfFile, stock, stockForFreezerPlan = [], mealIngredients, setMealIngredients, mealPhotoPreview,
  setMealFileKey, mealBusy, meals, searchBox, searchQuery = '', mealStatus,
  setMealStatus, mealCat, setMealCat, mealSort, setMealSort,
  mealsView, isEditing, cancelEdit, saveMeal, editPhotoFile,
  setEditPhotoFile, editPhotoRemove, setEditPhotoRemove, editPdfFile, setEditPdfFile,
  editPdfRemove, setEditPdfRemove, editIngredients, setEditIngredients, fileUrls,
  openRecipes, setOpenRecipes, plannedByMeal, recookMeal, takeMeal,
  addMealPortion, allowManualAddToEmpty = false, startEdit, deleteMeal, freezerLog, structuredRecipeEditing = false, canEditFreezerType = true, onStartCooking, cookingModeDisabled
}) {
  const { t, formats, unifiedPortions } = useFreezerLocale();
  const quantity = value => freezerQuantity(formats, value);
  const describeAllocation = (location, count) => t('freezer.location.allocated', { location: location || t('freezer.location.unassigned'), count: quantity(count) });
  const locationLabel = value => freezerLocationLabel(layouts, value, describeAllocation);
  const [locationFilter, setLocationFilter] = useState('all');
  const ingredientStock = unifiedPortions ? stockForFreezerPlan : stock;
  const selectedLocation = resolveFreezerInventoryLocation(layouts, locationFilter);
  const activeSearch = searchQuery.trim();
  const assignedStock = stockForFreezerPlan.filter(item => item.freezerBoxId);
  const visibleStock = selectFreezerInventoryStock(assignedStock, { search: activeSearch, status: mealStatus, category: mealCat, sort: mealSort });
  const filterKey = JSON.stringify([selectedLocation, mealStatus, mealCat, activeSearch]);
  return (
    <div className="freezer-page">
      <div className="page-title freezer-page-title">
        <div>
          <p className="eyebrow">{t('freezer.header.eyebrow')}</p>
          <h1>{t('freezer.header.title')}</h1>
          <p>{t('freezer.header.servings', { count: quantity(totalPortions) })}</p>
        </div>
        {freezerView === 'stock' && <button type="button"
          className={`${showMealForm ? 'secondary' : 'primary'} freezer-add-meal`}
          aria-label={t(showMealForm ? 'freezer.form.close' : 'freezer.form.add')}
          aria-expanded={showMealForm} title={t(showMealForm ? 'freezer.form.close' : 'freezer.form.add')}
          onClick={() => setShowMealForm(value => !value)}>
          {showMealForm ? <X size={20} aria-hidden="true"/> : <Plus size={20} aria-hidden="true"/>}
          <span className="freezer-add-label">{t(showMealForm ? 'freezer.form.close' : 'freezer.form.add')}</span>
        </button>}
      </div>

      <div className="freezer-view-navigation">{viewControl}</div>

      {freezerView === 'layout' && (
        <FreezerLayoutView layouts={layouts} meals={meals} stock={stockForFreezerPlan} update={updateLayouts} onMutateLayout={onMutateLayout} setMessage={setMessage}
          onMoveMeal={onMoveLayoutMeal} onTransferPortions={onTransferPortions} fileUrls={fileUrls}/>
      )}

      {freezerView === 'stock' && (
        <>
          {showMealForm && (
          <form className="form-card card" onSubmit={addMeal}>
            <h2><Plus size={18}/> {t('freezer.form.add')}</h2>

            <div className="form-grid">
              <label>
                {t('freezer.form.name')}
                <input
                  required
                  value={mealForm.name}
                  onChange={e =>
                    setMealForm({ ...mealForm, name: e.target.value })
                  }
                  placeholder={t('freezer.form.example')}
                />
              </label>

              {(canEditFreezerType || unifiedPortions) && <FreezerItemTypeSelect value={mealForm.freezerItemType}
                onChange={freezerItemType => setMealForm(previous => ({ ...previous, freezerItemType }))}/>}

              <label>
                {t('freezer.form.date')}
                <input
                  type="date"
                  value={mealForm.date}
                  onChange={e =>
                    setMealForm({ ...mealForm, date: e.target.value })
                  }
                />
              </label>

              <label>
                {t(unifiedPortions ? 'freezer.form.total' : 'freezer.form.medium')}
                <input
                  type="number"
                  min={unifiedPortions ? 1 : 0}
                  value={mealForm.portions}
                  onChange={e =>
                    setMealForm({ ...mealForm, portions: e.target.value, ...(unifiedPortions ? { portionsS: 0 } : {}) })
                  }
                />
              </label>

              {!unifiedPortions && <label>
                {t('freezer.form.small')}
                <input
                  type="number"
                  min="0"
                  value={mealForm.portionsS}
                  onChange={e =>
                    setMealForm({ ...mealForm, portionsS: e.target.value })
                  }
                />
              </label>}

              <FreezerLocationPicker layouts={layouts} location={mealForm.location} box={mealForm.box}
                onChange={assignment => setMealForm(previous => ({ ...previous, ...assignment }))}/>

              <label>
                {t('freezer.form.category')}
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
                {t('freezer.form.recipeLink')}
                <input
                  value={mealForm.recipeUrl}
                  onChange={e =>
                    setMealForm({ ...mealForm, recipeUrl: e.target.value })
                  }
                  placeholder={t('freezer.form.linkExample')}
                />
              </label>

              <label>
                {t('freezer.form.recipeText')}
                <textarea
                  rows={2}
                  value={mealForm.recipeText}
                  onChange={e =>
                    setMealForm({ ...mealForm, recipeText: e.target.value })
                  }
                  placeholder={t('freezer.form.optional')}
                />
              </label>

              <label key={'ph' + mealFileKey}>
                {t('freezer.form.photo')}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  capture="environment"
                  onChange={e => setMealPhotoFile(e.target.files?.[0] || null)}
                />
              </label>

              <label key={'pd' + mealFileKey}>
                {t('freezer.form.pdf')}
                <input
                  type="file"
                  accept="application/pdf"
                  onChange={e => setMealPdfFile(e.target.files?.[0] || null)}
                />
              </label>
            </div>

            {!isFreezerIngredient(mealForm) && structuredRecipeEditing && <StructuredRecipeEditor t={t} formats={formats} stock={ingredientStock} meals={meals} storageVersion={unifiedPortions ? 2 : 1}
              value={mealForm.recipeDetails ?? createRecipeDetailsDraft()}
              onChange={recipeDetails => setMealForm(previous => ({ ...previous, recipeDetails }))}/>}

            {!isFreezerIngredient(mealForm) && <IngredientsEditor t={t} normalized={unifiedPortions}
              stock={ingredientStock}
              value={mealIngredients}
              onChange={setMealIngredients}
            />}

            {mealPhotoPreview && (
              <div style={{ margin: '12px 0' }}>
                <img
                  src={mealPhotoPreview}
                  alt={t('freezer.form.photoPreview')}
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
                  {t('freezer.form.removePhoto')}
                </button>
              </div>
            )}

            <button className="primary" disabled={mealBusy}>
              <Plus size={16}/> {t(mealBusy ? 'common.actions.saving' : isFreezerIngredient(mealForm) ? 'freezer.form.saveIngredient' : 'freezer.form.saveMeal')}
            </button>
          </form>
          )}

          <FreezerInventoryFilters meals={meals} stock={assignedStock} layouts={layouts}
            searchControl={searchBox(t(assignedStock.length ? 'freezer.filter.searchAll' : 'freezer.filter.searchMeal'))}
            mealStatus={mealStatus} setMealStatus={setMealStatus} mealCat={mealCat} setMealCat={setMealCat}
            mealSort={mealSort} setMealSort={setMealSort} location={selectedLocation} setLocation={setLocationFilter}/>

          <FreezerInventoryBoard layouts={layouts} meals={mealsView} stock={visibleStock} isEditing={isEditing}
            location={selectedLocation} filterKey={filterKey}
            revealMatches={selectedLocation !== 'all' || mealStatus !== 'all' || Boolean(mealCat) || Boolean(activeSearch)}
            renderMeal={(entry, columnId) => {
            const x = entry.meal;
            if (isEditing(x.id)) {
              const normalizedIngredient = unifiedPortions && isFreezerIngredient(x);
              const editableFields = normalizedIngredient ? ['name', 'freezerItemType', 'date', 'category'] :
                unifiedPortions ? ['name', 'category', 'recipeUrl', 'recipeText'] : null;
              return (
                <div key={x.id} className="freezer-meal-editor">
                <EditForm
                  key={x.id}
                  t={t}
                  fields={[
                    ...mealFields(t, unifiedPortions).filter(([key]) => editableFields
                      ? editableFields.includes(key) : canEditFreezerType || key !== 'freezerItemType'),
                    ...(structuredRecipeEditing && !normalizedIngredient ? [['recipeDetails']] : [])
                  ]}
                  renderField={(field, values, setValues) => field === 'freezerItemType'
                    ? <FreezerItemTypeSelect key="freezerItemType" value={values.freezerItemType}
                      onChange={freezerItemType => setValues(previous => ({ ...previous, freezerItemType }))}/>
                    : field === 'recipeDetails'
                    ? <StructuredRecipeEditor t={t} formats={formats} stock={ingredientStock} meals={meals} storageVersion={unifiedPortions ? 2 : 1} key="recipeDetails" value={values.recipeDetails}
                      onChange={recipeDetails => setValues(previous => ({ ...previous, recipeDetails }))}/>
                    : field === 'portions' && unifiedPortions
                    ? <p key="portions">{t('freezer.item.portionCount', { count: quantity(x.portions) })}</p>
                    : field === 'location'
                    ? x.portionLocations !== undefined
                      ? <p key="location" className="muted">{t('freezer.location.editHint', { locations: locationLabel(x) })}</p>
                      : <FreezerLocationPicker key="location" layouts={layouts} location={values.location} box={values.box}
                        onChange={assignment => setValues(previous => ({ ...previous, ...assignment }))}/>
                    : field === 'box' ? null : undefined}
                  initial={{ ...x, portionsM: x.portions - (x.small || 0), portionsS: x.small || 0,
                    recipeDetails: createRecipeDetailsDraft(x) }}
                  busy={mealBusy}
                  onCancel={cancelEdit}
                  onSave={f => saveMeal(x.id, f)}
                  extra={
                    !normalizedIngredient && <RecipeEditor t={t} normalized={unifiedPortions}
                      meal={x} stock={ingredientStock} editPhotoFile={editPhotoFile}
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
                    <a className="freezer-compact-photo" href={url} target="_blank" rel="noreferrer" title={t('freezer.item.openPhoto')}>
                      <img src={url} alt={t('freezer.item.photo', { name: x.name })}/>
                    </a>
                  ) : <CookingPot size={16} className="freezer-compact-placeholder" aria-hidden="true"/>}
                  <b className="plan-name">{x.name}</b>
                  {isFreezerIngredient(x) && <small className="freezer-item-type" style={badgeStyle('info')}>{t('freezer.item.ingredient')}</small>}
                </div>
                <div className="freezer-compact-summary">
                  <div className="freezer-compact-portions">
                    <b>{quantity(entry.portions)}</b>{' '}<small className="freezer-portion-label">{t('freezer.item.portions')}</small><small className="freezer-portion-short" aria-hidden="true">{t('freezer.item.portionShort')}</small>
                    {!unifiedPortions && entry.small > 0 && <small className="freezer-compact-sizes">
                      {allocatedMedium > 0 ? t('freezer.item.sizeSplit', { medium: quantity(allocatedMedium), small: quantity(entry.small) }) : t('freezer.item.allSmall')}
                    </small>}
                    {plannedByMeal[x.id] > 0 && <small className="freezer-compact-sizes">
                      {t(x.portionLocations !== undefined ? 'freezer.item.plannedTotal' : 'freezer.item.planned', { count: quantity(plannedByMeal[x.id]) })}
                    </small>}
                  </div>
                  <button type="button" className="secondary freezer-compact-disclosure" title={t('freezer.item.details')}
                    aria-label={t('freezer.item.detailsNamed', { name: x.name })} aria-expanded={open} aria-controls={panelId}
                    onClick={() => setOpenRecipes(o => ({ ...o, [detailKey]: !o[detailKey] }))}>
                    <Ellipsis size={20} aria-hidden="true"/>
                  </button>
                </div>
                {empty && <span className="freezer-empty-label" style={badgeStyle('warn')}>{t('freezer.item.empty')}</span>}
                <div id={panelId} className="freezer-compact-expanded" hidden={!open}>
                  {open && <>
                    <div className="freezer-compact-details">
                      <div className="plan-head">
                        <span title={t(empty ? 'freezer.item.emptyLowercase' : ageKeys[age])}
                          className="freezer-age-indicator" style={{ background: empty ? 'var(--color-muted)' : AGE_COLOR[age] }}/>
                        <small title={formats.formatDate(x.date)}>{empty ? t('freezer.age.last', { date: formats.formatDate(x.date) }) : t('freezer.age.days', { count: quantity(daysSince(x.date)) })}</small>
                      </div>
                      {x.category && <small>{x.category}</small>}
                      <small className="freezer-compact-links">
                        {x.pdfPath && (pdf
                          ? <a href={pdf} target="_blank" rel="noreferrer"><FileText size={12}/> PDF</a>
                          : <span className="muted">{t('freezer.item.pdfLoading')}</span>)}
                        {x.recipeUrl && <a href={x.recipeUrl} target="_blank" rel="noreferrer"><ExternalLink size={12}/> {t('freezer.item.link')}</a>}
                      </small>
                    </div>
                    <div className="freezer-compact-recipe-details">
                      <small style={{ display: 'block' }}>
                        {formats.formatDate(x.date)} · {entry.locations.length > 0
                          ? entry.locations.map(location => {
                              const label = locationLabel(location) || t('freezer.location.unassigned');
                              return x.portionLocations !== undefined
                                ? describeAllocation(label, location.medium + location.small) : label;
                            }).join(' / ')
                          : locationLabel(x)}
                      </small>
                      {x.ingredients?.length > 0 && (
                        <small style={{ display: 'block' }}>
                          {t('freezer.item.recipeIngredients', { items: x.ingredients.map(i => i.name + (i.qty > 1 ? ' ×' + quantity(i.qty) : '')).join(' · ') })}
                        </small>
                      )}
                      {x.recipeText && (
                        <p style={{ whiteSpace: 'pre-wrap', margin: '6px 0 0' }}>
                          {x.recipeText}
                        </p>
                      )}
                    </div>

                    {x.portionLocations !== undefined && <small className="muted freezer-whole-meal-note">
                      {t('freezer.item.wholeMeal', { count: quantity(x.portions) })}
                    </small>}
                    <div className="meal-actions">
                      {onStartCooking && !isFreezerIngredient(x) && (
                        <button type="button" className="primary" id={'cooking-recipe-' + x.id}
                          disabled={cookingModeDisabled} onClick={event => onStartCooking(x.id, event.currentTarget.id)}>
                          {t('freezer.actions.cook')}
                        </button>
                      )}
                      {empty && !isFreezerIngredient(x) ? (
                        <button
                          type="button" className="primary"
                          title={t('freezer.actions.recookHint')}
                          onClick={() => recookMeal(x)}
                        >
                          <Plus size={16}/> {t('freezer.actions.recook')}
                        </button>
                      ) : null}
                      {(!empty || isFreezerIngredient(x)) && (
                        <>
                          {!unifiedPortions && small > 0 && medium > 0 ? (
                            <>
                              <button type="button" title={t('freezer.actions.takeMediumHint')} onClick={() => takeMeal(x.id, 'M')}>
                                <Minus size={16}/> {t('freezer.actions.takeMedium')}
                              </button>
                              <button type="button" title={t('freezer.actions.takeSmallHint')} onClick={() => takeMeal(x.id, 'S')}>
                                <Minus size={16}/> {t('freezer.actions.takeSmall')}
                              </button>
                            </>
                          ) : (
                            <button type="button" onClick={() => takeMeal(x.id)}>
                              <Minus size={16}/> {t('freezer.actions.takeOne')}
                            </button>
                          )}
                        </>
                      )}
                      {(!empty || isFreezerIngredient(x) || allowManualAddToEmpty) && (
                        <>
                          {unifiedPortions ? (
                            <button type="button" onClick={() => addMealPortion(x.id)}>
                              <Plus size={16}/> {t('freezer.actions.addOne')}
                            </button>
                          ) : <>
                          <button type="button" title={t('freezer.actions.addMediumHint')} onClick={() => addMealPortion(x.id, 'M')}>
                            <Plus size={16}/> M
                          </button>
                          <button type="button" title={t('freezer.actions.addSmallHint')} onClick={() => addMealPortion(x.id, 'S')}>
                            <Plus size={16}/> S
                          </button>
                          </>}
                        </>
                      )}

                      <button type="button" title={t('freezer.actions.edit')} onClick={() => startEdit(x.id)}>
                        <Pencil size={16} aria-hidden="true"/> {t('freezer.actions.edit')}
                      </button>

                      {(!unifiedPortions || !empty) && <button
                        type="button" className="danger-icon"
                        title={t(unifiedPortions ? 'freezer.actions.clearBatch' : 'freezer.actions.deleteMeal')}
                        onClick={() => deleteMeal(x)}
                      >
                        <Trash2 size={16} aria-hidden="true"/> {t(unifiedPortions ? 'freezer.actions.clearBatch' : 'freezer.actions.delete')}
                      </button>}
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
          heading={t('shared.inventory.movements', { count: quantity(freezerLog.length) })}
          t={t} formats={formats}
          searchControl={searchBox(t('freezer.filter.searchMeal'))}
          empty={t('freezer.item.emptyLog')}
        />
      )}
    </div>
  );
}
