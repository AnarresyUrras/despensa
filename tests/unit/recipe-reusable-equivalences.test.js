import { describe, expect, test } from 'vitest';
import { collectRecipeEquivalences, selectionReference, matchesProductReference } from '../../src/features/recipes/recipeEquivalences.js';
import { matchRecipeIngredient } from '../../src/features/recipes/ingredientMatching.js';
import { createRecipeDetailsDraft, serializeRecipeDetails } from '../../src/features/recipes/recipeDetails.js';

const original = { id: 'old', name: 'Basmati', ean: '123', productId: 'p1' };
const replacement = { ...original, id: 'new' };
const ingredient = { name: 'Reis', qty: 100, unit: 'g', ...selectionReference(original), reuseMapping: true };
const meals = [{ recipeIngredients: [ingredient] }];
describe('RECIPE-03 reusable product equivalences', () => {
  test('recovers confirmed identity after a stock record is replaced', () => {
    expect(matchRecipeIngredient({ name: ' REIS ' }, [replacement], collectRecipeEquivalences(meals)).stockId).toBe('new');
  });
  test('does not reuse a one-time association', () => {
    expect(collectRecipeEquivalences([{ recipeIngredients: [{ ...ingredient, reuseMapping: false }] }])).toEqual([]);
  });
  test('does not match conflicting EAN or catalog identity', () => {
    expect(matchesProductReference(ingredient, { ...replacement, ean: '456' })).toBe(false);
    expect(matchesProductReference(ingredient, { ...replacement, productId: 'p2' })).toBe(false);
  });
  test('does not fall back to a product name without a stable identity', () => {
    expect(matchesProductReference({ stockId: 'old' }, replacement)).toBe(false);
  });
  test('keeps duplicate physical stock entries ambiguous', () => {
    expect(matchRecipeIngredient({ name: 'Reis' }, [original, replacement], collectRecipeEquivalences(meals)).status).toBe('ambiguous');
  });
  test('preserves confirmed identity and reuse through serialization', () => {
    const meal = { recipeServings: null, recipeSteps: [], recipeIngredients: [ingredient] };
    expect(serializeRecipeDetails(createRecipeDetailsDraft(meal))).toEqual(meal);
  });
});
