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

const recipeShortageFields = new Set(['id', 'name', 'qty', 'unit', 'done', 'auto', 'note',
  'stockId', 'productId', 'catalogProductId', 'recipeLink']);

function isRecipeShortageWithState(item, done) {
  if (!item || typeof item !== 'object' || Array.isArray(item) ||
      !Object.keys(item).every(key => recipeShortageFields.has(key)) ||
      typeof item.id !== 'string' || item.id.length > 1024 ||
      typeof item.name !== 'string' || !item.name.trim() || [...item.name].length > 400 ||
      !['g', 'ml', 'Stk'].includes(item.unit) || !isValidManualShoppingQty(item.qty) ||
      item.done !== done || (item.auto !== undefined && item.auto !== false) ||
      item.stockId != null || item.productId != null || item.catalogProductId != null) return false;
  const name = item.name.trim().toLowerCase().normalize('NFC').replace(/\s+/gu, ' ');
  if (item.recipeLink) return item.id === 'physical-manual:linked:' + JSON.stringify([item.recipeLink.recipeId,item.recipeLink.sourceId,item.recipeLink.ingredientId]);
  return item.id === 'physical-manual:' + JSON.stringify([name, item.unit]);
}

export const isRemovableRecipeShortage = item => isRecipeShortageWithState(item, false);
export const isCompletedRecipeShortage = item => isRecipeShortageWithState(item, true);

// Check/uncheck and edit keep their stricter rules. A pending recipe ingredient
// explicitly added to the list may be removed without touching the recipe.
export function isManualShoppingRemoval(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === 2 && Object.hasOwn(value, 'id') && Object.hasOwn(value, 'expected') &&
    (isManualShoppingCheckable(value.expected) || isRemovableRecipeShortage(value.expected)) &&
    value.id === value.expected.id);
}
