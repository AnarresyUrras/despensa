import { isManualShoppingCheckable } from './normalizedManualShoppingCheck.js';
import { isCompletedRecipeShortage } from './normalizedManualShoppingEdit.js';

export const NORMALIZED_SHOPPING_CLEANUP_LIMIT = 500;

// The completed section also contains linked and historical entries. Only
// completed manual list records, never those projections, are safe to remove.
export const isClearableShoppingItem = item => item?.done === true &&
  (isManualShoppingCheckable(item) || isCompletedRecipeShortage(item));

export function clearableShoppingBatch(items) {
  return items.filter(isClearableShoppingItem).slice(0, NORMALIZED_SHOPPING_CLEANUP_LIMIT);
}

export function isNormalizedShoppingCleanup(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== 1 || !Object.hasOwn(value, 'items') ||
      !Array.isArray(value.items) || value.items.length === 0 ||
      value.items.length > NORMALIZED_SHOPPING_CLEANUP_LIMIT ||
      !value.items.every(isClearableShoppingItem)) return false;
  return new Set(value.items.map(item => item.id)).size === value.items.length;
}
