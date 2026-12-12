import { optionalDate, requireCount, requireId } from './batchValidation.js';
import { selectCookedBatches } from './batchSelection.js';
import { cookedReservations } from './cookedBatchOperations.js';

// Release the previous allocation when editing the same day's plan.
export function allocatePlanPortions(data, { recipeId, date, medium, small }) {
  requireId(recipeId);
  if (!optionalDate(date) || !requireCount(requireCount(medium) + requireCount(small))) throw new RangeError('Invalid plan');
  if (!data.recipes.some(recipe => recipe.id === recipeId)) throw new Error('Unknown recipe');
  const id = 'plan:' + date;
  if (data.plan.some(plan => plan.id === id && plan.done !== false)) throw new Error('Completed plan cannot be changed');
  cookedReservations(data, recipeId);
  const reserved = cookedReservations({ ...data, plan: data.plan.filter(plan => plan.id !== id) }, recipeId);
  const allocations = new Map();
  for (const [size, field, quantity] of [['M', 'medium', medium], ['S', 'small', small]]) {
    let remaining = quantity;
    for (const batch of selectCookedBatches(data.cookedBatches, recipeId, size, reserved)) {
      if (!remaining) break;
      const take = Math.min(remaining, batch.available);
      const entry = allocations.get(batch.batchId) ?? { batchId: batch.batchId, medium: 0, small: 0 };
      entry[field] = take;
      allocations.set(batch.batchId, entry);
      remaining -= take;
    }
    if (remaining) throw new Error('Insufficient unreserved portions');
  }
  return [...allocations.values()];
}
