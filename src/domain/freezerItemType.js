export const FREEZER_MEAL = 'meal';
export const FREEZER_INGREDIENT = 'ingredient';

// Legacy rows without classification keep their original meaning.
export function isFreezerIngredient(item) {
  return item?.freezerItemType === FREEZER_INGREDIENT;
}

export function freezerItemTypeForEdit(original, value) {
  if (value !== FREEZER_MEAL && value !== FREEZER_INGREDIENT) return {};
  return original.freezerItemType || value === FREEZER_INGREDIENT ? { freezerItemType: value } : {};
}

export function isPendingFreezerMeal(data, id) {
  return data.cooks.some(entry => entry.mealId === id) || data.plan.some(entry => entry.mealId === id && !entry.done);
}
