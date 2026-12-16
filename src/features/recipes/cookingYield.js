import { recipeServingCount } from './recipeDetails.js';

export function hasCookingYield(meal) {
  return Number.isSafeInteger(meal?.recipeServings) && meal.recipeServings > 0 &&
    Array.isArray(meal.recipeIngredients) && meal.recipeIngredients.length > 0;
}

// Confirm the total cooked yield independently of the portions going into the freezer.
export function askCookingYield(meal, suggested, setMessage = () => {}) {
  if (!hasCookingYield(meal)) return {};
  const raw = prompt('Wie viele Rezeptportionen habt ihr insgesamt gekocht (auch bereits gegessene)?',
    String(recipeServingCount(suggested) ?? meal.recipeServings));
  if (raw === null) return null;
  const cookedServings = recipeServingCount(raw);
  if (cookedServings === null) {
    setMessage('Bitte eine gültige Anzahl gekochter Portionen angeben.');
    return null;
  }
  return {
    cookedServings,
    expectedRecipeServings: meal.recipeServings,
    expectedRecipeIngredients: structuredClone(meal.recipeIngredients)
  };
}

export function cookingYieldKey(meal) {
  return JSON.stringify([meal.id, meal.recipeServings, meal.recipeIngredients]);
}
