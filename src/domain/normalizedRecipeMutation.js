import { isLinkedRecipeShopping } from './linkedRecipeShoppingContract.js';
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const id = value => typeof value === 'string' && value.trim().length > 0;
const fields = new Set(['name', 'category', 'recipeUrl', 'recipeText', 'photoPath', 'pdfPath',
  'ingredients', 'recipeServings', 'recipeSteps', 'recipeIngredients', 'recipeToTry', 'recipeFreezable']);

export function isNormalizedRecipeMutation(payload) {
  if (!object(payload) || !['changes,expected,id','changes,expected,id,linkedShopping'].includes(Object.keys(payload).sort().join(',')) || !id(payload.id)) return false;
  const { expected, changes } = payload;
  if (payload.linkedShopping !== undefined && !isLinkedRecipeShopping(payload.linkedShopping,true)) return false;
  if (expected !== null && (!object(expected) || expected.id !== payload.id || expected.freezerItemType === 'ingredient')) return false;
  if (changes === null) return expected !== null && expected.portions === 0;
  if (!object(changes) || !Object.keys(changes).length || Object.keys(changes).some(key => !fields.has(key))) return false;
  if (expected === null && (!id(changes.name) || !Object.hasOwn(changes, 'ingredients'))) return false;
  for (const [key, value] of Object.entries(changes)) {
    if (['ingredients', 'recipeIngredients', 'recipeSteps'].includes(key)) {
      if (!Array.isArray(value)) return false;
    } else if (key === 'recipeToTry') {
      if (typeof value !== 'boolean') return false;
    } else if (key === 'recipeFreezable') {
      if (value !== null && typeof value !== 'boolean') return false;
    } else if (key === 'recipeServings') {
      if (value !== null && (!Number.isSafeInteger(value) || value <= 0)) return false;
    } else if (typeof value !== 'string' || (key === 'name' && (!id(value) || value.length > 300))) return false;
  }
  return true;
}
