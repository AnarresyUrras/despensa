import { parseQuantity } from '../recipes/ingredientConversion.js';

const text = value => typeof value === 'string' ? value : '';
const validServings = value => Number.isSafeInteger(value) && value > 0;
const validIndex = (index, length) => Number.isInteger(index) && index >= 0 && index < length;

function quantity(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string' && value.trim()) return value;
  return null;
}

// Only explicit recipe metadata is used. Physical freezer portions are not
// the original yield, and legacy notes are not necessarily ordered steps.
export function getCookingRecipe(meal) {
  if (typeof meal?.id !== 'string' || !meal.id.trim()) {
    throw new TypeError('Cooking mode requires a stable recipe ID.');
  }
  const steps = Array.isArray(meal.recipeSteps) &&
    meal.recipeSteps.every(step => typeof step === 'string' && step.trim())
    ? meal.recipeSteps.map(step => step.trim()) : [];
  const culinary = Array.isArray(meal.recipeIngredients) && meal.recipeIngredients.length > 0;
  const ingredients = culinary ? meal.recipeIngredients : meal.ingredients;
  return {
    id: meal.id,
    title: text(meal.name),
    steps,
    text: text(meal.recipeText),
    recipeUrl: text(meal.recipeUrl),
    pdfPath: text(meal.pdfPath),
    photoPath: text(meal.photoPath),
    baseServings: validServings(meal.recipeServings) ? meal.recipeServings : null,
    quantitySource: culinary ? 'recipe' : 'inventory',
    ingredients: (Array.isArray(ingredients) ? ingredients : [])
      .filter(ingredient => ingredient && (text(ingredient.name).trim() || text(ingredient.stockId).trim()))
      .map(ingredient => ({
        stockId: text(ingredient.stockId),
        name: text(ingredient.name),
        quantity: quantity(ingredient.qty),
        unit: text(ingredient.unit)
      }))
  };
}

// Compare exact recipe content, rather than a freezer count or a lossy hash.
// This is an in-memory marker; storage and identity scoping are separate.
function recipeRevision(recipe) {
  return JSON.stringify([recipe.steps, recipe.text, recipe.ingredients,
    recipe.baseServings, recipe.quantitySource, recipe.recipeUrl, recipe.pdfPath, recipe.photoPath]);
}

export function createCookingSession(recipe) {
  return {
    recipeId: recipe.id,
    revision: recipeRevision(recipe),
    currentStep: recipe.steps.length ? 0 : null,
    completedSteps: [],
    checkedIngredients: [],
    servings: recipe.baseServings
  };
}

function validIndices(values, length) {
  return Array.isArray(values)
    ? [...new Set(values.filter(index => validIndex(index, length)))].sort((a, b) => a - b)
    : [];
}

export function restoreCookingSession(recipe, saved) {
  const initial = createCookingSession(recipe);
  if (saved?.recipeId !== initial.recipeId || saved.revision !== initial.revision) return initial;
  return {
    ...initial,
    currentStep: validIndex(saved.currentStep, recipe.steps.length) ? saved.currentStep : initial.currentStep,
    completedSteps: validIndices(saved.completedSteps, recipe.steps.length),
    checkedIngredients: validIndices(saved.checkedIngredients, recipe.ingredients.length),
    servings: recipe.baseServings !== null && validServings(saved.servings) ? saved.servings : initial.servings
  };
}

export function goToStep(recipe, state, index) {
  return validIndex(index, recipe.steps.length) ? { ...state, currentStep: index } : state;
}

export function moveStep(recipe, state, direction) {
  if ((direction !== -1 && direction !== 1) || !validIndex(state.currentStep, recipe.steps.length)) return state;
  return goToStep(recipe, state, state.currentStep + direction);
}

function toggleIndex(values, index) {
  return values.includes(index)
    ? values.filter(value => value !== index)
    : [...values, index].sort((a, b) => a - b);
}

export function toggleStep(recipe, state, index) {
  return validIndex(index, recipe.steps.length)
    ? { ...state, completedSteps: toggleIndex(state.completedSteps, index) } : state;
}

export function toggleIngredient(recipe, state, index) {
  return validIndex(index, recipe.ingredients.length)
    ? { ...state, checkedIngredients: toggleIndex(state.checkedIngredients, index) } : state;
}

export function changeServings(recipe, state, servings) {
  return recipe.baseServings !== null && validServings(servings) ? { ...state, servings } : state;
}

// Only numeric quantities with an explicit recipe yield can be scaled.
// The result is display-only, never an inventory deduction.
export function getIngredientQuantity(recipe, state, index) {
  if (!validIndex(index, recipe.ingredients.length)) return null;
  const original = recipe.ingredients[index].quantity;
  if (recipe.quantitySource !== 'recipe' || !validServings(recipe.baseServings) || !validServings(state.servings) || state.servings === recipe.baseServings) return original;
  const numeric = parseQuantity(original);
  if (numeric === null) return original;
  const scaled = numeric * (state.servings / recipe.baseServings);
  return Number.isFinite(scaled) && scaled > 0 ? scaled : null;
}
