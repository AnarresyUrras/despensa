import { defaultTranslator } from '../../i18n/index.js';
import { LOC_FREEZER_BIG } from '../../constants/locations.js';
import { today } from '../../utils/dates.js';
import { num } from '../../utils/numbers.js';
import { cleanIngs, consumeIngredients } from './ingredientRules.js';
import { recipeDetailsForSave } from './recipeDetails.js';
import { FREEZER_MEAL, freezerItemTypeForEdit, isFreezerIngredient, isPendingFreezerMeal } from '../../domain/freezerItemType.js';
import { inventoryEditPayload } from '../../services/inventoryWorkflows.js';
import { findFreezerCompartment } from '../freezer/freezerLayoutRules.js';
import { applyMealLocations, mealLocationKey, resizeMealLocations } from '../freezer/mealLocationRules.js';

const normUrl = u => {
  const t = (u || '').trim();
  return t && !/^https?:\/\//i.test(t) ? 'https://' + t : t;
};

export function createRecipeActions({
  supabase,
  dataRef,
  mealForm,
  mealIngredients,
  mealPhotoFile,
  mealPdfFile,
  beginFileAction,
  getFileDraft,
  prepareFiles,
  currentFileAction,
  fileDraftsRef,
  setMealForm,
  setMealPhotoFile,
  setMealPdfFile,
  setMealFileKey,
  setMealIngredients,
  setShowMealForm,
  offerMissing,
  finishFileAction,
  runInventoryWorkflow,
  update,
  logMove,
  formRetry,
  setMessage,
  editIngredients,
  editPhotoRemove,
  editPdfRemove,
  editPhotoFile,
  editPdfFile,
  editing,
  setEditing,
  t = defaultTranslator.t
}) {

  function validAssignment(box, previousBox) {
    if (box === previousBox || typeof box !== 'string' || !box.startsWith('freezer-box:')) return true;
    if (findFreezerCompartment(dataRef.current.freezerLayouts ?? [], box)) return true;
    setMessage(t('recipes.action.boxRemoved'));
    return false;
  }

  const addMeal = async e => {
    e.preventDefault();
    if (!mealForm.name.trim() || !validAssignment(mealForm.box)) return;
    const action = beginFileAction();
    if (!action) return;
    try {
      const rawIngredient = isFreezerIngredient(mealForm);
      const details = rawIngredient ? {} : recipeDetailsForSave(mealForm.recipeDetails);
      const draft = getFileDraft('add-meal', [mealForm, mealIngredients], mealPhotoFile, mealPdfFile);
      const id = draft.id;
      const files = mealPhotoFile || mealPdfFile ? await prepareFiles(draft, action) : { photoPath: '', pdfPath: '' };
      if (!files || !currentFileAction(action)) return;
      const { photoPath, pdfPath } = files;
      const nM = Math.max(0, Math.round(+mealForm.portions || 0));
      const nS = Math.max(0, Math.round(+mealForm.portionsS || 0));

      const meal = {
        id,
        name: mealForm.name.trim(),
        date: mealForm.date,
        portions: nM + nS,
        small: nS,
        location: mealForm.location,
        box: mealForm.box,
        category: mealForm.category,
        photoPath,
        pdfPath,
        ingredients: rawIngredient ? [] : cleanIngs(mealIngredients),
        ...freezerItemTypeForEdit({}, mealForm.freezerItemType),
        recipeUrl: normUrl(mealForm.recipeUrl),
        recipeText: mealForm.recipeText,
        ...details
      };

      const onSaved = result => {
        fileDraftsRef.current.delete('add-meal');
        setMealForm({
          ...mealForm,
          name: '', portions: '1', portionsS: '0', box: '', recipeUrl: '', recipeText: '', freezerItemType: FREEZER_MEAL,
          recipeDetails: undefined
        });
        setMealPhotoFile(null);
        setMealPdfFile(null);
        setMealFileKey(k => k + 1);
        setMealIngredients([]);
        setShowMealForm(false);
        offerMissing(result);
      };
      if (supabase) {
        finishFileAction(action);
        return await runInventoryWorkflow('create_cooked_meal', { meal }, onSaved, files.attachments);
      }
      let res = { used: [], missing: [] };
      update(d => {
        d.freezerMeals.push(meal);
        logMove(
          d, meal, 'in', meal.portions,
          rawIngredient ? 'Neue TK-Zutat' : nS > 0 ? `Neues Gericht (${nM}× M, ${nS}× S)` : 'Neues Gericht',
          'freezer'
        );
        if (!rawIngredient) res = consumeIngredients(d, meal, 'Gekocht: ' + meal.name, logMove);
      }, () => onSaved(res), formRetry('add-meal', [mealForm, mealIngredients, id, photoPath, pdfPath]));
    } catch (error) {
      if (currentFileAction(action)) setMessage(t('recipes.action.saveError', { detail: String(error.message || error) }));
    } finally {
      finishFileAction(action);
    }
  };

  const saveMeal = async (id, f) => {
    const cur = dataRef.current.freezerMeals.find(x => x.id === id);
    if (!cur || !validAssignment(f.box, editing?.original?.box ?? cur.box)) return;
    if (isFreezerIngredient(f) && !isFreezerIngredient(cur) && isPendingFreezerMeal(dataRef.current, id)) {
      setMessage(t('recipes.action.removeFromPlan'));
      return false;
    }
    if (cur.portionLocations !== undefined && mealLocationKey(cur) !== mealLocationKey(f)) {
      setMessage(t('recipes.action.movePortions'));
      return false;
    }
    const action = beginFileAction();
    if (!action) return;
    const kind = 'edit-meal-' + id;
    try {
      const details = recipeDetailsForSave(f.recipeDetails, supabase ? editing?.original ?? cur : cur);
      const draft = getFileDraft(kind, [f, editIngredients, editPhotoRemove, editPdfRemove], editPhotoFile, editPdfFile, id);
      const originalPhoto = editPhotoRemove ? '' : cur.photoPath || '';
      const originalPdf = editPdfRemove ? '' : cur.pdfPath || '';
      const files = editPhotoFile || editPdfFile ? await prepareFiles(draft, action, originalPhoto, originalPdf) : { photoPath: originalPhoto, pdfPath: originalPdf };
      if (!files || !currentFileAction(action)) return;
      const { photoPath, pdfPath } = files;
      if (supabase) {
        const original = editing?.original;
        if (!original || original.id !== id) return false;
        const nM = Math.round(num(f.portionsM));
        const nS = Math.round(num(f.portionsS));
        const payload = inventoryEditPayload('meal', original, {
          name: f.name.trim() || original.name, date: f.date || original.date,
          portions: nM + nS, small: nS, location: f.location, box: f.box, category: f.category,
          recipeUrl: normUrl(f.recipeUrl), recipeText: f.recipeText,
          photoPath: editPhotoFile || editPhotoRemove ? photoPath : original.photoPath || '',
          pdfPath: editPdfFile || editPdfRemove ? pdfPath : original.pdfPath || '',
          ingredients: cleanIngs(editIngredients),
          ...freezerItemTypeForEdit(original, f.freezerItemType),
          ...details
        });
        finishFileAction(action);
        return await runInventoryWorkflow('edit_inventory_item', payload, () => {
          fileDraftsRef.current.delete(kind);
          setEditing(null);
        }, files.attachments);
      }
      const saved = update(d => {
        const m = d.freezerMeals.find(x => x.id === id);
        if (!m) return;
        const before = m.portions;

        m.name = f.name.trim() || m.name;
        m.date = f.date || m.date;
        const nM = Math.round(num(f.portionsM));
        const nS = Math.round(num(f.portionsS));
        if (m.portionLocations !== undefined) {
          applyMealLocations(m, resizeMealLocations(m, nM, nS, d.freezerLayouts));
        } else {
          m.portions = nM + nS;
          m.small = nS;
          m.location = f.location;
          m.box = f.box;
        }
        m.category = f.category;
        m.recipeUrl = normUrl(f.recipeUrl);
        m.recipeText = f.recipeText;
        m.photoPath = photoPath;
        m.pdfPath = pdfPath;
        m.ingredients = cleanIngs(editIngredients);
        Object.assign(m, freezerItemTypeForEdit(m, f.freezerItemType), details);

        const diff = m.portions - before;
        if (diff !== 0) {
          logMove(d, m, diff > 0 ? 'in' : 'out', Math.abs(diff), 'Korrektur', 'freezer');
        }
      }, () => {
        fileDraftsRef.current.delete(kind);
        setEditing(null);
      }, formRetry(kind, [f, editIngredients, photoPath, pdfPath]));
      if (supabase) await saved;
    } catch (error) {
      if (currentFileAction(action)) setMessage(t('recipes.action.saveError', { detail: String(error.message || error) }));
    } finally {
      finishFileAction(action);
    }
  };

  // Neues Rezept = Gericht ohne Portionen (Vorlage im Gefrierschrank-Bereich)
  const createRecipe = async ({ name, recipeUrl, photo, pdf, ingredients, recipeDetails, recipeText = '' }) => {
    const action = beginFileAction();
    if (!action) return null;
    try {
      const details = recipeDetailsForSave(recipeDetails);
      const draft = getFileDraft('create-recipe', [name, recipeUrl, ingredients, details, recipeText], photo, pdf);
      const id = draft.id;
      const files = photo || pdf ? await prepareFiles(draft, action) : { photoPath: '', pdfPath: '' };
      if (!files || !currentFileAction(action)) return null;
      const { photoPath, pdfPath } = files;
      const meal = {
        id,
        name: name.trim(),
        date: today(),
        portions: 0,
        small: 0,
        location: LOC_FREEZER_BIG,
        box: '',
        category: '',
        photoPath,
        pdfPath,
        ingredients: cleanIngs(ingredients),
        recipeUrl: normUrl(recipeUrl),
        recipeText,
        ...details
      };
      const result = update(
        d => d.freezerMeals.push(meal),
        () => fileDraftsRef.current.delete('create-recipe'),
        formRetry('create-recipe', [
          name, recipeUrl, ingredients, id, photoPath, pdfPath, details, recipeText
        ]),
        false,
        files.attachments
      );
      const saved = supabase ? await result : result;
      return saved && currentFileAction(action) ? id : null;
    } catch (error) {
      if (currentFileAction(action)) setMessage(t('recipes.action.recipeSaveError', { detail: String(error.message || error) }));
      return null;
    } finally {
      finishFileAction(action);
    }
  };

  return {
    addMeal,
    saveMeal,
    createRecipe
  };
}
