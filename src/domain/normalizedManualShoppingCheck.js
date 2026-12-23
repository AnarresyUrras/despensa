import { isRemovableRecipeShortage } from './normalizedRecipeShortage.js';
const allowed = new Set(['id', 'name', 'qty', 'done', 'unit', 'auto', 'note', 'stockId', 'productId', 'catalogProductId']);
const protectedId = /^(?:auto|rez|check|dismiss|bought|restock|physical-manual):/u;
const object = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));

export function isManualShoppingCheckable(row) {
  return object(row) && Object.keys(row).every(key => allowed.has(key)) &&
    typeof row.id === 'string' && row.id.trim() !== '' && !protectedId.test(row.id) &&
    typeof row.name === 'string' && row.name.trim() !== '' &&
    Number.isFinite(row.qty) && row.qty > 0 && row.qty <= Number.MAX_SAFE_INTEGER &&
    typeof row.done === 'boolean' && (row.auto === undefined || row.auto === false) &&
    row.stockId == null && row.productId == null && row.catalogProductId == null;
}

export function isManualShoppingCheck(value) {
  return object(value) && Object.keys(value).length === 3 &&
    ['id', 'expected', 'checked'].every(key => Object.hasOwn(value, key)) &&
    (isManualShoppingCheckable(value.expected) || isRemovableRecipeShortage(value.expected)) && value.id === value.expected.id &&
    typeof value.checked === 'boolean' && value.checked !== (isRemovableRecipeShortage(value.expected) ? value.expected.cartChecked === true : value.expected.done);
}
