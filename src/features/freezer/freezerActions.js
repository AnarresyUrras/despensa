import { num } from '../../utils/numbers.js';
import { today } from '../../utils/dates.js';
import { appendLocalCookingBatch } from '../../domain/localCookedMeals.js';
import { takeLocalPortion, addLocalPortion } from './portionRules.js';
import { consumeIngredients } from '../recipes/ingredientRules.js';
import { inventoryEditPayload } from '../../services/inventoryWorkflows.js';

// Fragt M- und S-Portionen ab; null = abgebrochen
export const askPortions = (textM, defM) => {
  const aM = prompt(textM, defM);
  if (aM === null) return null;
  const aS = prompt('Wie viele S-Portionen (klein)?', '0');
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
  offerMissing
}) {

  // 1 Portion entnehmen; ohne Größe zuerst M, sonst die vorhandene Größe
  const takeMeal = (id, size) => {
    if (supabase) {
      const meal = dataRef.current.freezerMeals.find(x => x.id === id);
      if (!meal || meal.portions <= 0) return false;
      const quantity = size || (meal.portions > (meal.small || 0) ? 'M' : 'S');
      return adjustInventory(id, quantity, -1);
    }
    return update(d => takeLocalPortion(d, id, size, logMove));
  };

  const addMealPortion = (id, size) =>
    supabase ? adjustInventory(id, size, 1) : update(d => addLocalPortion(d, id, size, logMove));

  const recookMeal = x => {
    const ask = askPortions('Wie viele M-Portionen (normal) habt ihr eingefroren?', '4');
    if (!ask) return;
    const { nM, nS } = ask;
    const n = nM + nS;
    if (!n) return;
    if (supabase) return runInventoryWorkflow('recook_meal', { mealId: x.id, medium: nM, small: nS }, offerMissing);
    let res = { used: [], missing: [] };
    update(d => {
      const m = d.freezerMeals.find(m => m.id === x.id);
      if (m) {
        if (m.portions > 0 || d.recipes?.some(recipe => recipe.id === m.id)) {
          appendLocalCookingBatch(d, m, nM, nS, today());
        } else {
          m.portions = n;
          m.small = nS;
          m.date = today();
        }
        logMove(
          d, m, 'in', n,
          nS > 0 ? `Neu zubereitet (${nM}× M, ${nS}× S)` : 'Neu zubereitet',
          'freezer'
        );
        res = consumeIngredients(d, m, 'Gekocht: ' + m.name, logMove);
      }
    }, () => offerMissing(res));
  };

  const deleteMeal = x => {
    if (!confirm(`„${x.name}“ endgültig löschen? Leere Gerichte bleiben sonst als Vorlage erhalten (inkl. Rezept).`)) return;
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
    deleteMeal
  };
}
