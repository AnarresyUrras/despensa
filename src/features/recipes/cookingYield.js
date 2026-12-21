import { recipeServingCount } from './recipeDetails.js';
import { defaultTranslator } from '../../i18n/index.js';

export function hasCookingYield(meal) {
  return Number.isSafeInteger(meal?.recipeServings) && meal.recipeServings > 0 &&
    Array.isArray(meal.recipeIngredients) && meal.recipeIngredients.length > 0;
}

// Confirm the total cooked yield independently of the portions going into the freezer.
export function askCookingYield(meal, suggested, setMessage = () => {}, t = defaultTranslator.t) {
  if (!hasCookingYield(meal)) return {};
  const raw = prompt(t('recipes.completion.askYield'),
    String(recipeServingCount(suggested) ?? meal.recipeServings));
  if (raw === null) return null;
  return confirmedCookingYield(meal, raw, setMessage, t);
}

export function confirmedCookingYield(meal, raw, setMessage = () => {}, t = defaultTranslator.t) {
  if (!hasCookingYield(meal)) return {};
  const cookedServings = recipeServingCount(raw);
  if (cookedServings === null) {
    setMessage(t('recipes.completion.invalidYield'));
    return null;
  }
  return {
    cookedServings,
    expectedRecipeServings: meal.recipeServings,
    expectedRecipeIngredients: structuredClone(meal.recipeIngredients)
  };
}

// Shared validation for interactive completion and the action boundary.
export function readCookingCompletion(values, { requiresYield, requiresFrozen = false }) {
  const count = raw => {
    const text = String(raw ?? '').trim();
    const number = Number(text);
    return /^\d+$/.test(text) && Number.isSafeInteger(number) ? number : null;
  };
  const medium = count(values?.medium);
  const small = count(values?.small);
  const cookedServings = requiresYield ? recipeServingCount(values?.cookedServings) : undefined;
  if (medium === null || small === null || !Number.isSafeInteger(medium + small) ||
      (requiresFrozen && medium + small === 0) || (requiresYield && cookedServings === null)) return null;
  return { medium, small, ...(requiresYield ? { cookedServings } : {}) };
}

export function cookingYieldKey(meal) {
  return JSON.stringify([meal.id, meal.recipeServings, meal.recipeIngredients]);
}
