import { expect, test } from 'vitest';
import { automaticIngredientReference, completeIngredientReferences, prepareImportedRecipeDetails } from '../../src/features/recipes/automaticIngredientReferences.js';

const salt = { id: 'salt', productId: 'p-salt', name: 'Salz' };
const oil = { id: 'oil', productId: 'p-oil', name: 'Olivenöl' };
const pantry = [salt, oil, { id: 'pepper', productId: 'p-pepper', name: 'Schwarzer Pfeffer' }];
const ingredient = (name, patch = {}) => ({ name, qty: '5', unit: 'g', ...patch });

test('uses full normalized names and confirmed reusable mappings but never fuzzy word matches', () => {
  expect(automaticIngredientReference(ingredient(' SALZ '), pantry, [], 2)).toEqual({stockId:'salt',productId:'p-salt',reuseMapping:true});
  expect(automaticIngredientReference(ingredient('Pfeffer'), pantry, [], 2)).toBeNull();
  expect(automaticIngredientReference(ingredient('Öl'), pantry, [{ingredientName:'Öl', productId:'p-oil'}], 2)).toMatchObject({stockId:'oil',productId:'p-oil',reuseMapping:true});
  expect(automaticIngredientReference(ingredient(''), pantry, [], 2)).toBeNull();
});
test('refuses different products with the same name, conflicting/stale mappings, and legacy duplicate placements', () => {
  expect(automaticIngredientReference(ingredient('Salz'), [...pantry,{...salt,id:'other',productId:'other-p'}], [], 2)).toBeNull();
  expect(automaticIngredientReference(ingredient('Salz'), pantry, [{ingredientName:'Salz',productId:'p-oil'}], 2)).toBeNull();
  expect(automaticIngredientReference(ingredient('Salz'), pantry, [{ingredientName:'Salz',productId:'gone'}], 2)).toBeNull();
  expect(automaticIngredientReference(ingredient('Salz'), [...pantry,{...salt,id:'a-salt'}], [], 1)).toBeNull();
  expect(automaticIngredientReference(ingredient('Salz'), [...pantry,{...salt,id:'a-salt'}], [], 2)).toMatchObject({stockId:'a-salt',productId:'p-salt'});
});
test('completes only empty assignments, retaining ingredient amounts, identifiers and existing one-off mappings', () => {
  const prior = ingredient('Salz',{stockId:'old',productId:'old-salt',shoppingIngredientId:'existing',reuseMapping:false});
  const empty = ingredient('Öl',{shoppingIngredientId:'new'});
  const meals = [{recipeIngredients:[ingredient('Öl',{stockId:'oil',productId:'p-oil',reuseMapping:true})]}];
  expect(completeIngredientReferences([prior,empty],pantry,meals,2)).toEqual([prior,{...empty,stockId:'oil',productId:'p-oil',reuseMapping:true}]);
  expect(prior.stockId).toBe('old'); expect(empty).not.toHaveProperty('stockId');
});
test('re-import preserves a uniquely named existing one-off link and abstains on ambiguous duplicate mappings', () => {
  const previous = {recipeIngredients:[ingredient('Salz',{stockId:'old',productId:'p-old'}), ingredient('Öl',{stockId:'oil'}), ingredient('Öl',{stockId:'other'})]};
  const draft = {recipeServings:'2',recipeSteps:['Mix.'],recipeIngredients:[ingredient('Salz',{qty:'10'}),ingredient('Öl')]};
  const result = prepareImportedRecipeDetails(draft,previous,pantry,[],2);
  expect(result.recipeIngredients).toEqual([{...draft.recipeIngredients[0],stockId:'old',productId:'p-old'},draft.recipeIngredients[1]]);
  expect(result.recipeSteps).toEqual(draft.recipeSteps);
});
