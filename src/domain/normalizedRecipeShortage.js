const isValidManualShoppingQty = qty => Number.isFinite(qty) && qty > 0 && qty <= Number.MAX_SAFE_INTEGER;

const recipeShortageFields = new Set(['id', 'name', 'qty', 'unit', 'done', 'auto', 'note',
  'stockId', 'productId', 'catalogProductId', 'recipeLink', 'cartChecked']);

function isRecipeShortageWithState(item, done) {
  if (!item || typeof item !== 'object' || Array.isArray(item) ||
      !Object.keys(item).every(key => recipeShortageFields.has(key)) ||
      typeof item.id !== 'string' || item.id.length > 1024 ||
      typeof item.name !== 'string' || !item.name.trim() || [...item.name].length > 400 ||
      !['g', 'ml', 'Stk'].includes(item.unit) || !isValidManualShoppingQty(item.qty) ||
      (item.cartChecked !== undefined && (item.cartChecked !== true || done)) || item.done !== done || (item.auto !== undefined && item.auto !== false) ||
      item.stockId != null || item.productId != null || item.catalogProductId != null) return false;
  const name = item.name.trim().toLowerCase().normalize('NFC').replace(/\s+/gu, ' ');
  if (item.recipeLink) return item.id === 'physical-manual:linked:' + JSON.stringify([item.recipeLink.recipeId,item.recipeLink.sourceId,item.recipeLink.ingredientId]);
  return item.id === 'physical-manual:' + JSON.stringify([name, item.unit]);
}

export const isRemovableRecipeShortage = item => isRecipeShortageWithState(item, false);
export const isCompletedRecipeShortage = item => isRecipeShortageWithState(item, true);

