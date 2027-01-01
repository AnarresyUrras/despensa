import { describe, test } from 'vitest';
import assert from 'node:assert/strict';
import { createRecipeDetailsDraft, serializeRecipeDetails, scaleRecipeDetails, isStructuredRecipeEditingEnabled } from '../../src/features/recipes/recipeDetails.js';

const legacy = { id: 'legacy', portions: 12, small: 4, recipeText: 'Keep notes', pdfPath: 'fixture/pdf',
  ingredients: [{ stockId: 'rice', name: 'Rice', qty: 2 }] };

describe('RECIPE-02: structured recipe details', () => {
  test('does not infer servings, culinary amounts or steps from legacy inventory data', () => {
    assert.deepEqual(createRecipeDetailsDraft(legacy), {
      recipeServings: '', recipeSteps: [], recipeIngredients: []
    });
    assert.equal(legacy.portions, 12);
  });

  test('preserves order, trims input and separates culinary quantities from inventory counts', () => {
    const draft = { recipeServings: '4', recipeSteps: [' Chop ', 'Cook'], recipeIngredients: [
      { name: ' Rice ', qty: ' 0,5 ', unit: ' kg ' },
      { name: 'Salt', qty: '', unit: '' },
      { name: 'Oil', qty: '1–2', unit: 'EL' }
    ] };
    assert.deepEqual(serializeRecipeDetails(draft), {
      recipeServings: 4, recipeSteps: ['Chop', 'Cook'], recipeIngredients: [
        { name: 'Rice', qty: 0.5, unit: 'kg' },
        { name: 'Salt', qty: null, unit: '' },
        { name: 'Oil', qty: '1–2', unit: 'EL' }
      ]
    });
    assert.equal(draft.recipeIngredients[0].qty, ' 0,5 ');
    assert.equal(legacy.ingredients[0].qty, 2);
  });

  test('allows empty metadata without inventing servings or steps', () => {
    assert.deepEqual(serializeRecipeDetails(createRecipeDetailsDraft(legacy)), {
      recipeServings: null, recipeSteps: [], recipeIngredients: []
    });
  });

  test('round trips confirmed metadata and leaves the original record unchanged', () => {
    const meal = { ...legacy, recipeServings: 3, recipeSteps: ['First', 'Second'], recipeIngredients: [
      { name: 'Salt', qty: null, unit: '' }, { name: 'Oil', qty: 1.5, unit: 'EL' }
    ] };
    const draft = createRecipeDetailsDraft(meal);
    assert.deepEqual(serializeRecipeDetails(draft), {
      recipeServings: 3, recipeSteps: meal.recipeSteps, recipeIngredients: meal.recipeIngredients
    });
    draft.recipeSteps.reverse();
    draft.recipeIngredients[0].name = 'Changed';
    assert.deepEqual(meal.recipeSteps, ['First', 'Second']);
    assert.equal(meal.recipeIngredients[0].name, 'Salt');
  });

  test('rejects invalid servings, blank steps and nameless ingredients instead of silently saving', () => {
    const empty = createRecipeDetailsDraft(legacy);
    for (const recipeServings of ['0', '-1', '1.5', 'Infinity', '9007199254740992']) {
      assert.throws(() => serializeRecipeDetails({ ...empty, recipeServings }));
    }
    assert.throws(() => serializeRecipeDetails({ ...empty, recipeSteps: [' '] }));
    assert.throws(() => serializeRecipeDetails({ ...empty, recipeIngredients: [{ name: '', qty: '3', unit: 'g' }] }));
  });
});

describe('RECIPE-02: serving adjustment and rollout', () => {
  const draft = { recipeServings: '3', recipeSteps: ['Cook'], recipeIngredients: [
    { name: 'Turkey', qty: '500', unit: 'g' },
    { name: 'Stock', qty: '0,25', unit: 'l' },
    { name: 'Spice', qty: '1–2', unit: 'TL' },
    { name: 'Oil', qty: '1/3', unit: 'EL' },
    { name: 'Salt', qty: '', unit: 'nach Geschmack' },
    { name: 'Herbs', qty: 'some', unit: '' }
  ] };
  test('scales numeric amounts, ranges and fractions without changing units or source', () => {
    const next = scaleRecipeDetails(draft, '6');
    assert.equal(next.recipeServings, '6');
    assert.deepEqual(next.recipeIngredients.map(item => item.qty), ['1000', '0.5', '2–4', '2/3', '', 'some']);
    assert.deepEqual(next.recipeIngredients.map(item => item.unit), draft.recipeIngredients.map(item => item.unit));
    assert.equal(draft.recipeIngredients[0].qty, '500');
    assert.deepEqual(next.recipeSteps, draft.recipeSteps);
  });
  test('does not invent a factor for missing or invalid serving counts', () => {
    for (const raw of ['', '0', '1.5', '-1', 'Infinity']) {
      assert.deepEqual(scaleRecipeDetails(draft, raw).recipeIngredients, draft.recipeIngredients);
    }
    assert.deepEqual(scaleRecipeDetails({ ...draft, recipeServings: '' }, '6').recipeIngredients, draft.recipeIngredients);
  });
  test('retains the original representation when returning to the base yield', () => {
    assert.deepEqual(scaleRecipeDetails(draft, '3'), draft);
    assert.equal(scaleRecipeDetails(draft, '4').recipeIngredients[0].qty, '666.666667');
  });
  test('does not silently turn tiny amounts into zero or overflow into invalid numbers', () => {
    const extreme = { ...draft, recipeIngredients: [{ name: 'Tiny', qty: '0.000000001', unit: 'g' }, { name: 'Huge', qty: '9'.repeat(309), unit: 'g' }] };
    assert.deepEqual(scaleRecipeDetails(extreme, '1').recipeIngredients.map(item => item.qty), ['0.000000001', '9'.repeat(309)]);
  });
  test('cloud editing is enabled by default with an explicit false rollback switch', () => {
    assert.equal(isStructuredRecipeEditingEnabled(true, undefined), true);
    assert.equal(isStructuredRecipeEditingEnabled(true, 'true'), true);
    assert.equal(isStructuredRecipeEditingEnabled(true, 'false'), false);
    assert.equal(isStructuredRecipeEditingEnabled(false, 'false'), true);
  });
});

test('cost exclusions preserve explicit true and false through edit and scaling without changing ingredients',()=>{
  const meal = { recipeServings: 4, recipeIngredients: [
    {name:'Salz',qty:null,unit:'',ignoreCost:false},
    {name:'Butter',qty:10,unit:'g',stockId:'butter',ignoreCost:true},
    {name:'Rice',qty:300,unit:'g'}
  ] };
  const draft = createRecipeDetailsDraft(meal);
  assert.deepEqual(serializeRecipeDetails(draft).recipeIngredients, meal.recipeIngredients);
  const scaled = serializeRecipeDetails(scaleRecipeDetails(draft,8)).recipeIngredients;
  assert.equal(scaled[0].ignoreCost,false);
  assert.equal(scaled[1].ignoreCost,true);
  assert.equal(scaled[1].qty,20);
  assert.equal(scaled[1].stockId,'butter');
  assert.equal(Object.hasOwn(scaled[2],'ignoreCost'),false);
});
