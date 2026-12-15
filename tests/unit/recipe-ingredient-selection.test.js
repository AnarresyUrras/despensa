import { describe, expect, test } from 'vitest';
import { createRecipeDetailsDraft, serializeRecipeDetails, scaleRecipeDetails } from '../../src/features/recipes/recipeDetails.js';

const meal = { recipeServings: 2, recipeSteps: [], recipeIngredients: [{ name: 'Reis', qty: 100, unit: 'g', stockId: 'rice' }] };

describe('RECIPE-03 explicit ingredient selection', () => {
  test('preserves a selected stock ID through save and reload', () => {
    expect(serializeRecipeDetails(createRecipeDetailsDraft(meal))).toEqual(meal);
  });
  test('preserves selection when scaling servings', () => {
    const scaled = scaleRecipeDetails(createRecipeDetailsDraft(meal), 4);
    expect(serializeRecipeDetails(scaled).recipeIngredients[0]).toEqual({ name: 'Reis', qty: 200, unit: 'g', stockId: 'rice' });
  });
  test('does not add empty identifiers to legacy ingredients', () => {
    const draft = createRecipeDetailsDraft(meal);
    draft.recipeIngredients[0].stockId = '';
    expect(serializeRecipeDetails(draft).recipeIngredients[0]).toEqual({ name: 'Reis', qty: 100, unit: 'g' });
  });
});
