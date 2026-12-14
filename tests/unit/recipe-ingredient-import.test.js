import { describe, test } from 'vitest';
import assert from 'node:assert/strict';
import { parseRecipeIngredientLine, extractRecipeIngredients } from '../../src/features/recipes/import/recipeIngredientImport.js';
import { serializeRecipeDetails } from '../../src/features/recipes/recipeDetails.js';

const ingredient = (name, qty = '', unit = '') => ({ name, qty, unit });
const parse = (line, options) => parseRecipeIngredientLine(line, options);

describe('RECIPE-02: culinary ingredient extraction', () => {
  test('reads metric units and adjacent quantities without changing names', () => {
    assert.deepEqual(parse('• 500g rote Paprika').ingredient, ingredient('rote Paprika', '500', 'g'));
    assert.deepEqual(parse('2 kg Tomaten').ingredient, ingredient('Tomaten', '2', 'kg'));
    assert.deepEqual(parse('50 ml Olivenöl').ingredient, ingredient('Olivenöl', '50', 'ml'));
  });
  test('accepts comma and point decimal separators', () => {
    assert.deepEqual(parse('0,5 l Milch').ingredient, ingredient('Milch', '0.5', 'l'));
    assert.deepEqual(parse('1.5 cups flour').ingredient, ingredient('flour', '1.5', 'cups'));
  });
  test('extracts unambiguous German, Spanish and English units', () => {
    assert.deepEqual(parse('2 EL Öl').ingredient, ingredient('Öl', '2', 'EL'));
    assert.deepEqual(parse('3 dientes de ajo').ingredient, ingredient('ajo', '3', 'dientes'));
    assert.deepEqual(parse('1 tbsp olive oil').ingredient, ingredient('olive oil', '1', 'tbsp'));
  });
  test('does not convert culinary units into inventory packages', () => {
    assert.deepEqual(parse('2 Zwiebeln').ingredient, ingredient('Zwiebeln', '2'));
    assert.deepEqual(parse('1 Dose Tomaten (400 g)').ingredient, ingredient('Tomaten (400 g)', '1', 'Dose'));
    assert.deepEqual(parse('2 large eggs').ingredient, ingredient('large eggs', '2'));
  });
  test('handles common exact fractions and mixed numbers', () => {
    assert.deepEqual(parse('1/2 TL Salz').ingredient, ingredient('Salz', '0.5', 'TL'));
    assert.deepEqual(parse('1 1/2 cups water').ingredient, ingredient('water', '1.5', 'cups'));
    assert.deepEqual(parse('1½ EL Öl').ingredient, ingredient('Öl', '1.5', 'EL'));
    assert.deepEqual(parse('¼ l Brühe').ingredient, ingredient('Brühe', '0.25', 'l'));
  });
  test('keeps a nonterminating fraction exact rather than rounding it', () => {
    assert.deepEqual(parse('1/3 cup sugar').ingredient, ingredient('sugar', '1/3', 'cup'));
    assert.ok(parse('1/3 cup sugar').warnings.includes('exact-fraction'));
  });
  test('preserves ranges without choosing an endpoint', () => {
    assert.deepEqual(parse('1–2 EL Öl').ingredient, ingredient('Öl', '1–2', 'EL'));
    assert.deepEqual(parse('1 - 2 cloves garlic').ingredient, ingredient('garlic', '1 - 2', 'cloves'));
    assert.ok(parse('1-2 kg potatoes').warnings.includes('range-quantity'));
  });
  test('preserves approximate amounts and taste instructions', () => {
    assert.deepEqual(parse('ca. 200 g Mehl').ingredient, ingredient('Mehl', 'ca. 200', 'g'));
    assert.deepEqual(parse('Salz nach Geschmack').ingredient, ingredient('Salz', 'nach Geschmack'));
    assert.deepEqual(parse('sal al gusto').ingredient, ingredient('sal', 'al gusto'));
    assert.deepEqual(parse('pepper to taste').ingredient, ingredient('pepper', 'to taste'));
  });
  test('never invents amounts for unquantified ingredients', () => {
    assert.deepEqual(parse('Petersilie').ingredient, ingredient('Petersilie'));
    assert.ok(parse('Petersilie').warnings.includes('unknown-quantity'));
  });
  test('does not guess ambiguous thousands separators', () => {
    const result = parse('1.000 g Mehl');
    assert.deepEqual(result.ingredient, ingredient('1.000 g Mehl'));
    assert.ok(result.warnings.includes('ambiguous-number'));
    assert.deepEqual(parse('1.000 g Mehl', { locale: 'de' }).ingredient, ingredient('Mehl', '1000', 'g'));
    assert.deepEqual(parse('1,000 g flour', { locale: 'en' }).ingredient, ingredient('flour', '1000', 'g'));
    assert.deepEqual(parse('0.125 l water').ingredient, ingredient('water', '0.125', 'l'));
  });
  test('preserves ambiguous, invalid and nonpositive amounts for review', () => {
    for (const line of ['1/0 TL Salz', '-2 Eier', '0 g Zucker', '1.2.3 g Mehl', '2/3/4 cup oil', '2–1 g Salz', '1.000,5 g Mehl']) {
      const result = parse(line);
      assert.deepEqual(result.ingredient, ingredient(line));
      assert.ok(result.warnings.length > 0);
    }
  });
  test('does not mistake numeric product names or list numbering for quantities', () => {
    for (const line of ['7up', '1. Paprika', '2fast2furious']) {
      assert.deepEqual(parse(line).ingredient, ingredient(line));
    }
  });
  test('keeps unknown units with the ingredient rather than guessing a conversion', () => {
    assert.deepEqual(parse('2 unfamiliar-unit ingredient').ingredient, ingredient('unfamiliar-unit ingredient', '2'));
  });
  test('does not create empty names or rows from blanks and quantity-only lines', () => {
    assert.equal(parse('  '), null);
    assert.equal(parse('200 g').ingredient, null);
    assert.ok(parse('200 g').warnings.includes('missing-name'));
  });
  test('extracts only an explicitly identified ingredient section', () => {
    const source = 'Ajvar\nZutaten für 4 Portionen\n1 kg Paprika\nSalz nach Geschmack\nZubereitung\n1. Rösten.\n2. Pürieren.';
    const result = extractRecipeIngredients(source);
    assert.deepEqual(result.ingredients, [ingredient('Paprika', '1', 'kg'), ingredient('Salz', 'nach Geschmack')]);
    assert.deepEqual(result.lines.map(line => line.source), ['1 kg Paprika', 'Salz nach Geschmack']);
    assert.equal(result.foundSection, true);
  });
  test('supports Spanish and English headings and inline first ingredients', () => {
    assert.deepEqual(extractRecipeIngredients('Ingredientes: 2 huevos\n50 ml aceite\nPreparación:\nMezclar.').ingredients,
      [ingredient('huevos', '2'), ingredient('aceite', '50', 'ml')]);
    assert.deepEqual(extractRecipeIngredients('Ingredients for 4 servings\n2 tbsp oil\nInstructions\nMix.').ingredients,
      [ingredient('oil', '2', 'tbsp')]);
  });
  test('does not silently infer ingredients from an unstructured document', () => {
    const result = extractRecipeIngredients('2 Eier\nDann 5 Minuten kochen.');
    assert.deepEqual(result.ingredients, []);
    assert.equal(result.foundSection, false);
    assert.ok(result.warnings.includes('missing-ingredient-heading'));
  });
  test('keeps subgroup labels for review, detects missing ending and preserves duplicates', () => {
    const result = extractRecipeIngredients('Zutaten\nFür die Sauce:\n2 EL Öl\nFür den Teig:\n2 EL Öl');
    assert.deepEqual(result.ingredients, [ingredient('Öl', '2', 'EL'), ingredient('Öl', '2', 'EL')]);
    assert.ok(result.warnings.includes('missing-ingredient-end'));
    assert.equal(result.lines.filter(line => line.ingredient === null).length, 2);
  });
  test('does not treat numbered preparation instructions as ingredient rows', () => {
    const result = extractRecipeIngredients('Zutaten\n2 Eier\n1. Eier aufschlagen.\n2. Braten.');
    assert.deepEqual(result.ingredients, [ingredient('Eier', '2')]);
    assert.ok(result.warnings.includes('numbered-section-boundary'));
  });
  test('keeps repeated ingredient headings and inline ingredient rows distinct', () => {
    const result = extractRecipeIngredients('Ingredients\n2 eggs\nIngredients: 50 g flour\nMethod\nMix.');
    assert.deepEqual(result.ingredients, [ingredient('eggs', '2'), ingredient('flour', '50', 'g')]);
  });
  test('does not silently round amounts with excessive decimal precision', () => {
    const line = '0.1234567890123456789 g salt';
    assert.deepEqual(parse(line).ingredient, ingredient(line));
    assert.ok(parse(line).warnings.includes('precision-limit'));
  });
  test('does not interpret a fractional quantity as unquantified when a taste note follows', () => {
    assert.deepEqual(parse('½ TL Salz nach Geschmack').ingredient, ingredient('Salz nach Geschmack', '0.5', 'TL'));
  });
  test('produces the existing editor draft contract and preserves unknown quantities on save', () => {
    const { ingredients } = extractRecipeIngredients('Zutaten\n½ l Wasser\nSalz\n1–2 EL Öl\nZubereitung\nMischen.');
    const serialized = serializeRecipeDetails({ recipeServings: '', recipeSteps: [], recipeIngredients: ingredients });
    assert.deepEqual(serialized.recipeIngredients, [
      { name: 'Wasser', qty: 0.5, unit: 'l' }, { name: 'Salz', qty: null, unit: '' },
      { name: 'Öl', qty: '1–2', unit: 'EL' }
    ]);
    assert.equal(serialized.recipeServings, null);
  });
});
