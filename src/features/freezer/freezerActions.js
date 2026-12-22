import { isFreezerPortionAdjustment, isFreezerPortionTransfer } from '../../domain/normalizedFreezerPortion.js';
import { defaultTranslator } from '../../i18n/index.js';
import { num } from '../../utils/numbers.js';
import { today } from '../../utils/dates.js';
import { takeLocalPortion, addLocalPortion } from './portionRules.js';
import { askCookingYield, confirmedCookingYield, hasCookingYield, readCookingCompletion } from '../recipes/cookingYield.js';
import { consumeIngredients } from '../recipes/ingredientRules.js';
import { inventoryEditPayload } from '../../services/inventoryWorkflows.js';
import { findFreezerCompartment } from './freezerLayoutRules.js';
import { addMealLocations, applyMealLocations, mealLocationKey, readMealLocations, resizeMealLocations, transferMealPortions } from './mealLocationRules.js';
import { requestCookingDestination } from './cookingDestination.js';

// Fragt M- und S-Portionen ab; null = abgebrochen
export const askPortions = (textM, defM, t = defaultTranslator.t) => {
  const aM = prompt(textM, defM);
  if (aM === null) return null;
  const aS = prompt(t('freezer.actions.askSmall'), '0');
  if (aS === null) return null;
  return { nM: Math.round(num(aM)), nS: Math.round(num(aS)) };
};

export function createFreezerActions({
  supabase,
  dataRef,
  adjustInventory,
  update,
  logMove,
  runInventoryWorkflow,
  offerMissing,
  suggestedCookingYield = () => undefined,
  clearCookingYield = () => {},
  requestCookingFreezer,
  setMessage,
  t = defaultTranslator.t
}) {

  function adjustMealPortion(id, size, delta) {
    if (dataRef.current.storageVersion !== 2) return adjustInventory(id, size ?? 'M', delta);
    const payload = { mealId: id, size: size ?? 'any', delta };
    if (!isFreezerPortionAdjustment(payload) || !dataRef.current.freezerMeals.some(meal => meal.id === id)) return false;
    return runInventoryWorkflow('adjust_normalized_freezer_portion', payload);
  }

  // 1 Portion entnehmen; ohne Größe zuerst M, sonst die vorhandene Größe
  const takeMeal = (id, size) => {
    if (supabase) {
      const meal = dataRef.current.freezerMeals.find(x => x.id === id);
      if (!meal || meal.portions <= 0) return false;
      const quantity = dataRef.current.storageVersion === 2 ? size : size || (meal.portions > (meal.small || 0) ? 'M' : 'S');
      return adjustMealPortion(id, quantity, -1);
    }
    return update(d => takeLocalPortion(d, id, size, logMove));
  };

  const addMealPortion = (id, size) =>
    supabase ? adjustMealPortion(id, size, 1) : update(d => addLocalPortion(d, id, size, logMove));

  const recookMeal = (x, onSaved, quantities) => {
    const meal = dataRef.current.freezerMeals.find(meal => meal.id === x.id) ?? x;
    const completion = quantities === undefined ? undefined : readCookingCompletion(quantities, {
      requiresYield: hasCookingYield(meal), requiresFrozen: true
    });
    if (completion === null) {
      setMessage?.(t('freezer.validation.counts'));
      return;
    }
    const yieldPayload = completion
      ? confirmedCookingYield(meal, completion.cookedServings, setMessage, t)
      : askCookingYield(meal, suggestedCookingYield(meal), setMessage, t);
    if (yieldPayload === null) return;
    const onComplete = yieldPayload.cookedServings === undefined && !onSaved ? offerMissing : res => {
      if (yieldPayload.cookedServings !== undefined) clearCookingYield(meal);
      if (res) offerMissing(res);
      onSaved?.();
    };
    const ask = completion ? { nM: completion.medium, nS: completion.small } : askPortions(t('freezer.actions.askMedium'), String(yieldPayload.cookedServings ?? 4), t);
    if (!ask) return;
    const { nM, nS } = ask;
    const n = nM + nS;
    if (!n) return;
    return requestCookingDestination(dataRef, { mealName: meal.name, medium: nM, small: nS,
      cookedServings: yieldPayload.cookedServings }, requestCookingFreezer, selection => {
      if (supabase) return runInventoryWorkflow(dataRef.current.storageVersion === 2 ? 'recook_normalized_meal' : 'recook_meal', { mealId: x.id, medium: nM, small: nS, ...yieldPayload,
        ...(selection ? { freezerLayoutId: selection.freezerLayoutId, freezerBoxId: selection.freezerBoxId } : {}) }, onComplete);
      if (selection && dataRef.current.freezerMeals.find(m => m.id === x.id)?.portions !== 0) {
        setMessage?.(t('freezer.validation.recookChanged'));
        return false;
      }
      let res = { used: [], missing: [] };
      return update(d => {
        const m = d.freezerMeals.find(m => m.id === x.id);
        if (m) {
          if (selection) {
            applyMealLocations(m, addMealLocations(m, nM, nS, selection.address));
          } else if (m.portionLocations !== undefined) {
            applyMealLocations(m, resizeMealLocations(m, nM, nS, d.freezerLayouts));
          } else {
            m.portions = n;
            m.small = nS;
          }
          m.date = today();
          logMove(
            d, selection ? { ...m, ...selection.address } : m, 'in', n,
            nS > 0 ? `Neu zubereitet (${nM}× M, ${nS}× S)` : 'Neu zubereitet',
            'freezer'
          );
          res = consumeIngredients(d, m, 'Gekocht: ' + m.name, logMove, yieldPayload.cookedServings ?? null);
        }
      }, () => onComplete(res));
    }, setMessage, t);
  };

  // Move only the location fields; never submit recipe, attachment or portion changes.
  const moveMeal = (original, assignment, onSuccess) => {
    function validate(data) {
      const current = data.freezerMeals.find(meal => meal.id === original.id);
      if (!current || current.portionLocations !== undefined || (current.box ?? '') !== (original.box ?? '') ||
          (current.location ?? '') !== (original.location ?? '') ||
          current.portions !== original.portions || (current.small ?? 0) !== (original.small ?? 0)) {
        throw new Error(t('freezer.validation.mealChanged'));
      }
      if (assignment.box.startsWith('freezer-box:')) {
        const target = findFreezerCompartment(data.freezerLayouts ?? [], assignment.box);
        if (!target) throw new Error(t('freezer.validation.boxGone'));
        return { box: target.compartment.id, location: target.layout.name };
      }
      return { box: assignment.box, location: assignment.location };
    }
    try {
      const values = validate(dataRef.current);
      const payload = inventoryEditPayload('meal', original, values);
      if (!Object.keys(payload.changes).length) {
        onSuccess?.();
        return true;
      }
      if (supabase) return runInventoryWorkflow('edit_inventory_item', payload, onSuccess);
      return update(data => {
        const next = validate(data);
        Object.assign(data.freezerMeals.find(meal => meal.id === original.id), next);
      }, onSuccess);
    } catch (error) {
      setMessage(error.message);
      return false;
    }
  };

  // Cloud transfers use the atomic workflow, never absolute writes to the meal.
  const transferPortions = (original, source, assignment, quantities, onSuccess) => {
    function prepare(data) {
      const current = data.freezerMeals.find(meal => meal.id === original.id);
      if (!current || JSON.stringify(readMealLocations(current)) !== JSON.stringify(readMealLocations(original))) {
        throw new Error(t('freezer.validation.mealChanged'));
      }
      const target = findFreezerCompartment(data.freezerLayouts ?? [], assignment.box);
      if (assignment.box && !target) throw new Error(t('freezer.validation.boxGone'));
      const destination = target ? { box: target.compartment.id, location: target.layout.name }
        : { box: '', location: assignment.location };
      if (data.storageVersion === 2 && supabase) {
        const expectedLocations = readMealLocations(current);
        const available = expectedLocations.find(entry => mealLocationKey(entry) === mealLocationKey(source));
        const payload = { id: original.id, expectedLocations,
          source: { location: source.location ?? '', box: source.box ?? '' }, destination,
          total: quantities.total ?? quantities.medium + quantities.small };
        if (!isFreezerPortionTransfer(payload) || !available || payload.total > available.medium + available.small ||
            mealLocationKey(source) === mealLocationKey(destination)) {
          throw new Error(t('freezer.validation.moveChanged'));
        }
        return { payload, destination };
      }
      const next = transferMealPortions(current, source, destination, quantities);
      return { next, destination };
    }
    try {
      const { destination, payload } = prepare(dataRef.current);
      if (payload) return runInventoryWorkflow('transfer_normalized_freezer_portions', payload, onSuccess);
      if (supabase) {
        return runInventoryWorkflow('transfer_meal_portions', {
          id: original.id,
          expectedLocations: readMealLocations(original),
          source: { location: source.location ?? '', box: source.box ?? '' },
          destination,
          medium: quantities.medium,
          small: quantities.small
        }, onSuccess);
      }
      return update(data => {
        const { next } = prepare(data);
        applyMealLocations(data.freezerMeals.find(meal => meal.id === original.id), next);
      }, onSuccess);
    } catch (error) {
      setMessage(error.message);
      return false;
    }
  };

  const deleteMeal = x => {
    if (supabase && dataRef.current.storageVersion === 2) {
      if (x.portions <= 0 || !confirm(t('freezer.actions.confirmClearBatch', { name: x.name, count: x.portions }))) return false;
      return runInventoryWorkflow('clear_normalized_freezer_batch', { id: x.id, expected: x });
    }
    if (!confirm(t('freezer.actions.confirmDelete', { name: x.name }))) return;
    // Stored attachments are retained for verified cleanup.
    if (supabase) return runInventoryWorkflow('delete_inventory_item', inventoryEditPayload('meal', x));
    update(d => {
      const m = d.freezerMeals.find(m => m.id === x.id);
      if (m) logMove(d, m, 'out', m.portions, 'Gericht gelöscht', 'freezer');
      d.freezerMeals = d.freezerMeals.filter(m => m.id !== x.id);
    });
  };

  return {
    takeMeal,
    addMealPortion,
    recookMeal,
    deleteMeal,
    moveMeal,
    transferPortions
  };
}
