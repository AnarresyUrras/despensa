import { today } from '../../utils/dates.js';
import { askPortions } from '../freezer/freezerActions.js';
import { askCookingYield } from '../recipes/cookingYield.js';
import { consumeIngredients } from '../recipes/ingredientRules.js';
import { assignCookingSlot, removeCookingSlot } from './planRules.js';
import { addMealLocations, applyMealLocations } from '../freezer/mealLocationRules.js';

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
  setMessage
}) {

  const setCook = (slot, mealId, onSuccess) =>
    update(d => assignCookingSlot(d, slot, mealId), onSuccess, formRetry('cook-' + slot, mealId));

  const removeCook = slot =>
    update(d => removeCookingSlot(d, slot));

  // Rezept gekocht: Zutaten abbuchen, optional Portionen einfrieren
  const cookDone = slot => {
    const c = dataRef.current.cooks.find(x => x.id === 'cook:' + slot);
    if (!c) return;
    const meal = dataRef.current.freezerMeals.find(x => x.id === c.mealId);
    if (!meal) return;
    const yieldPayload = askCookingYield(meal, suggestedCookingYield(meal), setMessage);
    if (yieldPayload === null) return;
    const onComplete = yieldPayload.cookedServings === undefined ? offerMissing : res => {
      clearCookingYield(meal);
      if (res) offerMissing(res);
    };
    const ask = askPortions('Wie viele M-Portionen (normal) friert ihr ein? (0 = keine)', '0');
    if (!ask) return;
    const { nM, nS } = ask;
    const n = nM + nS;
    if (supabase) {
      return runInventoryWorkflow('complete_cooking', { cook: c, medium: nM, small: nS, ...yieldPayload }, onComplete);
    }

    let res = { used: [], missing: [] };
    update(d => {
      const m = d.freezerMeals.find(x => x.id === c.mealId);
      if (m) {
        if (n > 0) {
          if (m.portions <= 0) {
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
            d, m, 'in', n,
            nS > 0 ? `Gekocht (Wochenrezept) (${nM}× M, ${nS}× S)` : 'Gekocht (Wochenrezept)',
            'freezer'
          );
        }
        res = consumeIngredients(d, m, 'Gekocht: ' + m.name, logMove, yieldPayload.cookedServings ?? null);
      }
      d.cooks = d.cooks.filter(x => x.id !== c.id);
    }, () => onComplete(res));
  };

  return {
    setCook,
    removeCook,
    cookDone
  };
}
