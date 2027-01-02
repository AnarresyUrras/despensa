import { defaultTranslator } from '../../i18n/index.js';
import { LOC_FREEZER_BIG } from '../../constants/locations.js';
import { today } from '../../utils/dates.js';
import { num } from '../../utils/numbers.js';
import { cleanIngs, consumeIngredients } from './ingredientRules.js';
import { canDeleteRecipe } from './recipeLibrary.js';
import { ingredientReference } from './recipeEquivalences.js';
import { recipeDetailsForSave } from './recipeDetails.js';
import { linkedShoppingForRecipeEdit } from '../shopping/linkedRecipeShopping.js';
import { FREEZER_MEAL, freezerItemTypeForEdit, isFreezerIngredient, isPendingFreezerMeal } from '../../domain/freezerItemType.js';
import { inventoryEditPayload } from '../../services/inventoryWorkflows.js';
import { findFreezerCompartment } from '../freezer/freezerLayoutRules.js';
import { applyMealLocations, mealLocationKey, resizeMealLocations } from '../freezer/mealLocationRules.js';

const normUrl = u => {
  const t = (u || '').trim();
  return t && !/^https?:\/\//i.test(t) ? 'https://' + t : t;
};

function sameJson(first, second) {
  if (first === second) return true;
  if (!first || !second || typeof first !== 'object' || typeof second !== 'object' ||
      Array.isArray(first) !== Array.isArray(second)) return false;
  const keys = Object.keys(first);
  return keys.length === Object.keys(second).length && keys.every(key =>
    Object.hasOwn(second, key) && sameJson(first[key], second[key]));
}

function libraryIngredients(data, list, original = []) {
  if (sameJson(list, original)) return original;
  if (data.storageVersion !== 2) return cleanIngs(list);
  return (list ?? []).filter(item => item.stockId || item.name).map(item => {
    const { stockId, ...ingredient } = cleanIngs([item])[0];
    const stock = data.stock.find(row => row.id === stockId);
    const productId = stock?.productId ?? item.productId;
    if (!stockId && !productId) return ingredient;
    const product = data.products.find(row => row.id === productId);
    if (!product) throw new Error('Recipe ingredient no longer has a valid product reference');
    return { ...ingredient, ...ingredientReference({ stockId, productId, productEan: product.ean }) };
  });
}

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
      const normalized = Boolean(supabase && dataRef.current.storageVersion === 2);
      if (normalized && (!Number.isSafeInteger(Number(mealForm.portions)) || Number(mealForm.portions) < 1)) {
        setMessage(t('freezer.validation.counts'));
        return false;
      }
      const details = rawIngredient ? {} : recipeDetailsForSave(mealForm.recipeDetails);
      const draft = getFileDraft('add-meal', [mealForm, mealIngredients], mealPhotoFile, mealPdfFile);
      const id = draft.id;
      const files = mealPhotoFile || mealPdfFile ? await prepareFiles(draft, action) : { photoPath: '', pdfPath: '' };
      if (!files || !currentFileAction(action)) return;
      const { photoPath, pdfPath } = files;
      const nM = Math.max(0, Math.round(+mealForm.portions || 0));
      const nS = normalized ? 0 : Math.max(0, Math.round(+mealForm.portionsS || 0));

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
        ingredients: rawIngredient ? [] : normalized ? libraryIngredients(dataRef.current, mealIngredients) : cleanIngs(mealIngredients),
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
        return await runInventoryWorkflow(normalized ? 'create_normalized_freezer_batch' : 'create_cooked_meal',
          { meal }, onSaved, files.attachments, normalized ? id : undefined);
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
    if (!cur) return;
    if (supabase && dataRef.current.storageVersion === 2) {
      const original = editing?.original;
      if (!original || original.id !== id || !f.name.trim()) return false;
      if (isFreezerIngredient(original)) {
        return runInventoryWorkflow('edit_normalized_freezer_ingredient', {
          id, expected: original, changes: { name: f.name.trim(), date: f.date, category: f.category ?? '',
            freezerItemType: f.freezerItemType }
        }, () => setEditing(null));
      }
      const saved = await saveLibraryRecipe(original, {
        ...f, ingredients: editIngredients, photo: editPhotoFile, pdf: editPdfFile,
        removePhoto: editPhotoRemove, removePdf: editPdfRemove
      });
      if (saved) setEditing(null);
      return saved;
    }
    if (!validAssignment(f.box, editing?.original?.box ?? cur.box)) return;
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
  const createRecipe = async ({ name, category = '', recipeUrl, photo, pdf, ingredients, recipeDetails, recipeText = '', recipeToTry, recipeFreezable }) => {
    if (!name?.trim()) return null;
    const action = beginFileAction();
    if (!action) return null;
    try {
      const details = { ...recipeDetailsForSave(recipeDetails), ...(typeof recipeToTry === 'boolean' ? { recipeToTry } : {}), ...(recipeFreezable === null || typeof recipeFreezable === 'boolean' ? { recipeFreezable } : {}) };
      const draft = getFileDraft('create-recipe', [name, category, recipeUrl, ingredients, details, recipeText], photo, pdf);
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
        category,
        photoPath,
        pdfPath,
        ingredients: libraryIngredients(dataRef.current, ingredients),
        recipeUrl: normUrl(recipeUrl),
        recipeText,
        ...details
      };
      if (supabase && dataRef.current.storageVersion === 2) {
        const { name, category, photoPath, pdfPath, ingredients, recipeUrl, recipeText } = meal;
        const changes = { name, category, photoPath, pdfPath, ingredients, recipeUrl, recipeText, ...details };
        const existing = dataRef.current.freezerMeals.find(recipe => recipe.id === id);
        if (existing && Object.entries(changes).every(([key, value]) => sameJson(existing[key], value))) {
          fileDraftsRef.current.delete('create-recipe');
          return id;
        }
        finishFileAction(action);
        let confirmed = false;
        await runInventoryWorkflow('mutate_normalized_recipe', { id, expected: null, changes }, () => {
          confirmed = true;
        }, files.attachments, id);
        if (confirmed) fileDraftsRef.current.delete('create-recipe');
        return confirmed ? id : null;
      }
      const result = update(
        d => d.freezerMeals.push(meal),
        () => fileDraftsRef.current.delete('create-recipe'),
        formRetry('create-recipe', [
          name, category, recipeUrl, ingredients, id, photoPath, pdfPath, details, recipeText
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

  // Recipe-library edits are metadata-only, regardless of the current number
  // or location of frozen portions. Never use the create-cooked-meal workflow.
  const saveLibraryRecipe = async (original, form) => {
    const current = dataRef.current.freezerMeals.find(meal => meal.id === original.id);
    const normalized = Boolean(supabase && dataRef.current.storageVersion === 2);
    // Discarding a rejected outbox operation does not replace the editor's
    // immutable original. Never enqueue the same stale exact snapshot again,
    // or silently rebase a user's full recipe draft over concurrent changes.
    const originalStillCurrent = () => {
      const latest = dataRef.current.freezerMeals.find(meal => meal.id === original.id);
      if (!latest || isFreezerIngredient(latest) || !sameJson(latest, original)) {
        setMessage(t('recipes.library.changed'));
        return false;
      }
      return true;
    };
    if (normalized && !originalStillCurrent()) return false;
    if (!current || isFreezerIngredient(current) || !form.name.trim()) return false;
    const action = beginFileAction();
    if (!action) return false;
    const key = 'library-recipe-' + original.id;
    try {
      const changes = {
        name: form.name.trim(), category: form.category, recipeUrl: normUrl(form.recipeUrl),
        recipeText: form.recipeText,
        ingredients: libraryIngredients(dataRef.current, form.ingredients, original.ingredients),
        ...recipeDetailsForSave(form.recipeDetails, original),
        ...(typeof form.recipeToTry === 'boolean' ? { recipeToTry: form.recipeToTry } : {}),
        ...(form.recipeFreezable === null || typeof form.recipeFreezable === 'boolean' ? { recipeFreezable: form.recipeFreezable } : {})
      };
      const draft = getFileDraft(key, [original, changes, form.removePhoto, form.removePdf], form.photo, form.pdf, original.id);
      const oldPhoto = form.removePhoto ? '' : original.photoPath ?? '';
      const oldPdf = form.removePdf ? '' : original.pdfPath ?? '';
      const files = form.photo || form.pdf ? await prepareFiles(draft, action, oldPhoto, oldPdf) : { photoPath: oldPhoto, pdfPath: oldPdf };
      if (!files || !currentFileAction(action)) return false;
      Object.assign(changes, { photoPath: files.photoPath, pdfPath: files.pdfPath });
      const saved = () => {
        fileDraftsRef.current.delete(key);
        setMessage(t('recipes.library.saved'));
      };
      if (supabase) {
        // Attachments can take time to prepare. Check the same exact snapshot
        // immediately before computing linked shopping and admitting the write.
        if (normalized && !originalStillCurrent()) return false;
        const linkedShopping = normalized ? linkedShoppingForRecipeEdit(dataRef.current, original, changes) : null;
        const payload = normalized ? { id: original.id, expected: original, changes, ...(linkedShopping ? { linkedShopping } : {}) } : inventoryEditPayload('meal', original, changes);
        if (!Object.keys(payload.changes).length) { saved(); return true; }
        finishFileAction(action);
        let confirmed = false;
        await runInventoryWorkflow(normalized ? 'mutate_normalized_recipe' : 'edit_inventory_item', payload, () => {
          confirmed = true;
          saved();
        }, files.attachments);
        return confirmed;
      }
      if (!sameJson(current, original)) {
        setMessage(t('recipes.library.changed'));
        return false;
      }
      return update(data => Object.assign(data.freezerMeals.find(meal => meal.id === original.id), changes), saved);
    } catch (error) {
      if (currentFileAction(action)) setMessage(t('recipes.action.recipeSaveError', { detail: String(error.message || error) }));
      return false;
    } finally { finishFileAction(action); }
  };

  const deleteLibraryRecipe = async original => {
    const data = dataRef.current;
    const current = data.freezerMeals.find(meal => meal.id === original.id);
    if (!canDeleteRecipe(data, current) || !sameJson(current, original)) {
      setMessage(t('recipes.library.deleteBlocked'));
      return false;
    }
    const saved = () => setMessage(t('recipes.library.deleted'));
    if (supabase) {
      // The legacy delete RPC cannot verify concurrent plan dependencies.
      if (data.storageVersion !== 2) { setMessage(t('recipes.library.unsupported')); return false; }
      const linkedShopping = linkedShoppingForRecipeEdit(data, original, null);
      return runInventoryWorkflow('mutate_normalized_recipe', { id: original.id, expected: original, changes: null, ...(linkedShopping ? { linkedShopping } : {}) }, saved);
    }
    return update(next => { next.freezerMeals = next.freezerMeals.filter(meal => meal.id !== original.id); }, saved);
  };

  return {
    addMeal,
    saveMeal,
    createRecipe,
    saveLibraryRecipe,
    deleteLibraryRecipe
  };
}
