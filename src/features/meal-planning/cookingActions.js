import { COOK_SLOTS } from '../../constants/mealPlanning.js';
import { defaultTranslator } from '../../i18n/index.js';
import { isFreezerIngredient } from '../../domain/freezerItemType.js';
import { today } from '../../utils/dates.js';
import { askPortions } from '../freezer/freezerActions.js';
import { askCookingYield, confirmedCookingYield, hasCookingYield, readCookingCompletion } from '../recipes/cookingYield.js';
import { consumeIngredients } from '../recipes/ingredientRules.js';
import { assignCookingSlot, removeCookingSlot } from './planRules.js';
import { addMealLocations, applyMealLocations } from '../freezer/mealLocationRules.js';
import { requestCookingDestination } from '../freezer/cookingDestination.js';

export function createCookingActions({
  supabase,
  dataRef,
  update,
  formRetry,
  runInventoryWorkflow,
  logMove,
  offerMissing,
  suggestedCookingYield = () => undefined,
  clearCookingYield = () => {},
  requestCookingFreezer,
  setMessage,
  t = defaultTranslator.t
}) {

  function writeNormalizedSlot(slot, mealId, onSuccess) {
    if (!Number.isInteger(slot) || slot < 1 || slot > COOK_SLOTS) return false;
    const { cooks, freezerMeals } = dataRef.current;
    const expected = cooks.find(cook => cook.id === 'cook:' + slot) ?? null;
    if (mealId === null) {
      if (!expected) return false;
    } else {
      const meal = freezerMeals.find(candidate => candidate.id === mealId);
      if (!meal || isFreezerIngredient(meal)) return false;
    }
    return runInventoryWorkflow('set_normalized_cooking_slot', { slot, mealId, expected }, onSuccess);
  }

  const setCook = (slot, mealId, onSuccess) =>
    supabase && dataRef.current.storageVersion === 2
      ? writeNormalizedSlot(slot, mealId, onSuccess)
      : update(d => assignCookingSlot(d, slot, mealId), onSuccess, formRetry('cook-' + slot, mealId));

  const removeCook = slot =>
    supabase && dataRef.current.storageVersion === 2
      ? writeNormalizedSlot(slot, null, undefined)
      : update(d => removeCookingSlot(d, slot));

  // Rezept gekocht: Zutaten abbuchen, optional Portionen einfrieren
  const cookDone = (slot, onSaved, quantities) => {
    const c = dataRef.current.cooks.find(x => x.id === 'cook:' + slot);
    if (!c) return;
    const meal = dataRef.current.freezerMeals.find(x => x.id === c.mealId);
    if (!meal) return;
    const completion = quantities === undefined ? undefined : readCookingCompletion(quantities, {
      requiresYield: hasCookingYield(meal), requiresFrozen: false
    });
    if (completion === null) {
      setMessage?.(t('recipes.completion.invalidPortions'));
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
    const ask = completion ? { nM: completion.medium, nS: completion.small } : askPortions(t('recipes.completion.askFreeze'), String(yieldPayload.cookedServings ?? 0), t);
    if (!ask) return;
    const { nM, nS } = ask;
    const n = nM + nS;
    return requestCookingDestination(dataRef, { mealName: meal.name, medium: nM, small: nS,
      cookedServings: yieldPayload.cookedServings }, requestCookingFreezer, selection => {
      if (supabase) {
        return runInventoryWorkflow(dataRef.current.storageVersion === 2 ? 'complete_normalized_cooking' : 'complete_cooking', { cook: c, medium: nM, small: nS, ...yieldPayload,
          ...(selection ? { freezerLayoutId: selection.freezerLayoutId, freezerBoxId: selection.freezerBoxId } : {}) }, onComplete);
      }

      let res = { used: [], missing: [] };
      return update(d => {
        const m = d.freezerMeals.find(x => x.id === c.mealId);
        if (m) {
          if (n > 0) {
            if (selection) {
              if (m.portions <= 0) m.date = today();
              applyMealLocations(m, addMealLocations(m, nM, nS, selection.address));
            } else if (m.portions <= 0) {
              m.portions = n;
              m.small = nS;
              m.date = today();
            } else if (m.portionLocations !== undefined) {
              applyMealLocations(m, addMealLocations(m, nM, nS));
            } else {
              m.portions += n;
              m.small = (m.small || 0) + nS;
            }
            logMove(
              d, selection ? { ...m, ...selection.address } : m, 'in', n,
              nS > 0 ? `Gekocht (Wochenrezept) (${nM}× M, ${nS}× S)` : 'Gekocht (Wochenrezept)',
              'freezer'
            );
          }
          res = consumeIngredients(d, m, 'Gekocht: ' + m.name, logMove, yieldPayload.cookedServings ?? null);
        }
        d.cooks = d.cooks.filter(x => x.id !== c.id);
      }, () => onComplete(res));
    }, setMessage);
  };

  return {
    setCook,
    removeCook,
    cookDone
  };
}
