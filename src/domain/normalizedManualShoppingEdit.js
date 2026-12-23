import { isManualShoppingAdd } from './normalizedManualShopping.js';
import { isManualShoppingCheckable } from './normalizedManualShoppingCheck.js';

export const isValidManualShoppingQty = qty => Number.isFinite(qty) && qty > 0 && qty <= Number.MAX_SAFE_INTEGER;

// The editor only changes the name and quantity of open, unlinked manual
// entries. Its full original snapshot makes concurrent edits fail closed.
export function isManualShoppingEdit(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === 4 && ['id', 'expected', 'name', 'qty'].every(key => Object.hasOwn(value, key)) &&
    isManualShoppingCheckable(value.expected) && !value.expected.done && value.id === value.expected.id &&
    isManualShoppingAdd({ name: value.name }) && isValidManualShoppingQty(value.qty) &&
    (value.name !== value.expected.name || value.qty !== value.expected.qty));
}

export { isRemovableRecipeShortage, isCompletedRecipeShortage } from './normalizedRecipeShortage.js';
import { isRemovableRecipeShortage } from './normalizedRecipeShortage.js';

// Check/uncheck and edit keep their stricter rules. A pending recipe ingredient
// explicitly added to the list may be removed without touching the recipe.
export function isManualShoppingRemoval(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === 2 && Object.hasOwn(value, 'id') && Object.hasOwn(value, 'expected') &&
    (isManualShoppingCheckable(value.expected) || isRemovableRecipeShortage(value.expected)) &&
    value.id === value.expected.id);
}
