import { alphabeticalLabels } from '../../utils/alphabetical.js';
import { useEffect, useRef, useState } from 'react';
import { useAppLocale } from '../../i18n/appLocale.js';
import { Button } from '../../components/ui/Button.jsx';
import { StructuredRecipeEditor } from './StructuredRecipeEditor.jsx';
import { IngredientsEditor } from './IngredientsEditor.jsx';
import { prepareImportedRecipeDetails } from './automaticIngredientReferences.js';
import { createRecipeDetailsDraft } from './recipeDetails.js';
import { useRecipePdfImport } from './import/useRecipePdfImport.js';
import { RecipePdfReview } from './import/RecipePdfReview.jsx';
import { categoryLabel, recipeCategories } from './recipeLibrary.js';

export function RecipeLibraryForm({ meal, meals, stock, connected, normalized, structured, importPdf, focusIngredientIndex, saveNotice, onReviewSync, onReopenCurrent, disabled, onSave, onCancel }) {
  const { t, locale } = useAppLocale();
  const [form, setForm] = useState(() => ({
    ...((normalized || !connected) ? { recipeToTry: meal?.recipeToTry === true, recipeFreezable: typeof meal?.recipeFreezable === 'boolean' ? meal.recipeFreezable : null } : {}),
    name: meal?.name ?? '', category: meal?.category ?? '', recipeUrl: meal?.recipeUrl ?? '',
    recipeText: meal?.recipeText ?? '', recipeDetails: createRecipeDetailsDraft(meal, Boolean(meal?.shoppingIntents?.length)),
    ingredients: (meal?.ingredients ?? []).map(item => ({ ...item })),
    photo: null, pdf: null, removePhoto: false, removePdf: false
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const errorRef=useRef(null);
  useEffect(()=>{
    if(error && errorRef.current){
      errorRef.current.scrollIntoView?.({block:'center'});
      errorRef.current.focus({preventScroll:true});
    }
  },[error]);
  const pdfImport = useRecipePdfImport();
  const change = patch => setForm(previous => ({ ...previous, ...patch }));
  const categories = [...new Set([...recipeCategories, ...(meal?.category ? [meal.category] : [])])];

  async function submit(event) {
    event.preventDefault();
    if (busy || disabled || !form.name.trim() || (structured && pdfImport.blocked)) return;
    setBusy(true);
    setError(false);
    try {
      if (!(await onSave({ ...form, ...(structured ? {} : { recipeDetails: undefined }) }))) setError(true);
    } catch { setError(true); }
    finally { setBusy(false); }
  }

  function acceptPdf() {
    const imported = pdfImport.accept();
    if (imported) {
      const draft = prepareImportedRecipeDetails(imported.draft, form.recipeDetails, stock, meals, normalized ? 2 : 1);
      change({ name: form.name.trim() || imported.titleCandidate,
        recipeText: imported.sourceText, recipeDetails: meal?.shoppingIntents?.length ? { ...draft, recipeIngredients: draft.recipeIngredients.map(item => ({ ...item, shoppingIngredientId: crypto.randomUUID() })) } : draft });
    }
  }

  return <section className="card recipe-library-form">
    <h2>{t(meal ? 'recipes.library.edit' : 'recipes.library.new')}</h2>
    <form onSubmit={submit}>
      <fieldset disabled={busy || disabled} className="recipe-library-fieldset">
        <div className="form-grid">
          <label>{t('recipes.editor.name')}<input required maxLength={300} value={form.name} onChange={event => change({ name: event.target.value })}/></label>
          <label>{t('recipes.library.category')}<select value={form.category} onChange={event => change({ category: event.target.value })}>
            <option value="">{t('recipes.library.uncategorized')}</option>
            {alphabeticalLabels(categories, locale, category => categoryLabel(category, t)).map(category => <option key={category} value={category}>{categoryLabel(category, t)}</option>)}
          </select></label>
          {(normalized || !connected) && <>
            <label className="recipe-library-check"><input type="checkbox" checked={form.recipeToTry === true}
              onChange={event => change({ recipeToTry: event.target.checked })}/>{t('recipes.labels.toTry')}</label>
            <label>{t('recipes.labels.freezable')}<select value={form.recipeFreezable === true ? 'yes' : form.recipeFreezable === false ? 'no' : 'unknown'}
              onChange={event => change({ recipeFreezable: event.target.value === 'unknown' ? null : event.target.value === 'yes' })}>
              <option value="unknown">{t('recipes.labels.unknown')}</option>
              <option value="yes">{t('recipes.labels.yes')}</option>
              <option value="no">{t('recipes.labels.no')}</option>
            </select></label>
          </>}
          <label>{t('recipes.editor.link')}<input value={form.recipeUrl} onChange={event => change({ recipeUrl: event.target.value })}/></label>
          <label>{t('recipes.editor.photo')}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={!connected}
            onChange={event => change({ photo: event.target.files?.[0] ?? null, removePhoto: false })}/></label>
          <label>{t('recipes.editor.pdf')}<input type="file" accept="application/pdf" disabled={!connected} autoFocus={importPdf}
            onChange={event => { const pdf = event.target.files?.[0] ?? null; change({ pdf, removePdf: false }); if (structured) pdfImport.select(pdf); }}/></label>
          {meal?.photoPath && !form.photo && <label className="recipe-library-check"><input type="checkbox" checked={form.removePhoto}
            onChange={event => change({ removePhoto: event.target.checked })}/>{t('recipes.editor.removePhoto')}</label>}
          {meal?.pdfPath && !form.pdf && <label className="recipe-library-check"><input type="checkbox" checked={form.removePdf}
            onChange={event => change({ removePdf: event.target.checked })}/>{t('recipes.editor.removePdf')}</label>}
        </div>
        {!connected && <p className="muted">{t('recipes.library.connectedFiles')}</p>}
        {structured && <RecipePdfReview state={pdfImport.state} onAccept={acceptPdf} onSkip={pdfImport.skip}/>}
        {structured && <StructuredRecipeEditor compactInitially={Boolean(meal)} compactIngredients focusIngredientIndex={focusIngredientIndex} saveFocusedIngredient={!busy && !disabled && !pdfImport.blocked && Boolean(form.name.trim())} storageVersion={normalized ? 2 : 1} meals={meals} stock={stock}
          value={form.recipeDetails} onChange={recipeDetails => change({ recipeDetails })}/>}
        {(!normalized || form.ingredients.length > 0) && <details>
          <summary>{t('recipes.legacy.heading')}</summary>
          <IngredientsEditor normalized={normalized} stock={stock} value={form.ingredients} onChange={ingredients => change({ ingredients })}/>
        </details>}
        <label>{t('recipes.library.notes')}<textarea rows={4} value={form.recipeText} onChange={event => change({ recipeText: event.target.value })}/></label>
        <div className="recipe-library-actions">
          <Button type="submit" pending={busy} disabled={!form.name.trim() || (structured && pdfImport.blocked)}>{t('common.actions.save')}</Button>
        </div>
      </fieldset>
      {(error || onReopenCurrent) && <div ref={errorRef} tabIndex={-1} className="notice" role="alert">
        <p>{onReopenCurrent ? t('recipes.library.changed') : saveNotice || t('recipes.library.saveFailedKeepDraft')}</p>
        {onReviewSync && <Button variant="secondary" onClick={onReviewSync}>{t('recipes.library.reviewPendingSync')}</Button>}
        {onReopenCurrent && <Button variant="secondary" onClick={onReopenCurrent}>{t('recipes.library.reopenCurrent')}</Button>}
      </div>}
      <Button className="recipe-library-form-cancel" variant="secondary" disabled={busy} onClick={onCancel}>{t('common.actions.cancel')}</Button>
    </form>
  </section>;
}
