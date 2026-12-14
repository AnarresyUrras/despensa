import { describe, test } from 'vitest';
import assert from 'node:assert/strict';
import { parseRecipeText } from '../../src/features/recipes/import/recipeTextImport.js';
import { serializeRecipeDetails } from '../../src/features/recipes/recipeDetails.js';

const parse = (text, options) => parseRecipeText(text, options);
const times = (prepMinutes = null, cookMinutes = null, totalMinutes = null) => ({ prepMinutes, cookMinutes, totalMinutes });

describe('RECIPE-02: structured text import', () => {
  test('extracts German ingredients, servings and explicitly numbered steps', () => {
    const source = 'Ajvar\nZutaten für 4 Portionen\n1 kg Paprika\nSalz nach Geschmack\nZubereitung\n1. Rösten.\n2. Pürieren.';
    const result = parse(source);
    assert.equal(result.titleCandidate, 'Ajvar');
    assert.deepEqual(result.draft, { recipeServings: '4', recipeIngredients: [
      { name: 'Paprika', qty: '1', unit: 'kg' }, { name: 'Salz', qty: 'nach Geschmack', unit: '' }
    ], recipeSteps: ['Rösten.', 'Pürieren.'] });
    assert.equal(result.sourceText, source);
  });
  test('combines wrapped lines inside numbered steps and preserves order', () => {
    assert.deepEqual(parse('Zubereitung:\n1. Gemüse schneiden\nund gründlich waschen.\n\n2) Kochen.\n3. Servieren.').draft.recipeSteps,
      ['Gemüse schneiden\nund gründlich waschen.', 'Kochen.', 'Servieren.']);
  });
  test('recognizes explicit step labels in all three languages', () => {
    for (const [heading, marker] of [['Zubereitung', 'Schritt'], ['Preparación', 'Paso'], ['Instructions', 'Step']]) {
      assert.deepEqual(parse(`${heading}\n${marker} 1: A\n${marker} 2: B`).draft.recipeSteps, ['A', 'B']);
    }
  });
  test('preserves bullet steps without splitting sentences', () => {
    assert.deepEqual(parse('Directions\n• Chop. Wash.\n• Mix.\n  Add oil.').draft.recipeSteps, ['Chop. Wash.', 'Mix.\nAdd oil.']);
  });
  test('retains a free-text preparation block rather than guessing sentence boundaries', () => {
    const source = 'Anleitung: Öl erhitzen. 2 EL Wasser dazugeben.\nBei 180 °C backen.\n\nAbkühlen lassen.';
    const result = parse(source);
    assert.deepEqual(result.draft.recipeSteps, ['Öl erhitzen. 2 EL Wasser dazugeben.\nBei 180 °C backen.', 'Abkühlen lassen.']);
    assert.ok(result.warnings.includes('paragraph-steps-review'));
  });
  test('does not infer steps without an instruction heading', () => {
    const result = parse('Zutaten\n2 Eier\n1. Aufschlagen.\n2. Braten.');
    assert.deepEqual(result.draft.recipeSteps, []);
    assert.ok(result.warnings.includes('missing-instruction-heading'));
  });
  test('flags empty instruction sections', () => {
    const result = parse('Ingredients\n2 eggs\nInstructions\nNotes: None');
    assert.deepEqual(result.draft.recipeSteps, []);
    assert.ok(result.warnings.includes('empty-instruction-section'));
  });
  test('stops at notes and nutrition headings, not ordinary cooking prose', () => {
    assert.deepEqual(parse('Method\n1. Mix well.\nCook for 10 minutes.\nNutrition: 200 kcal\nNot a step').draft.recipeSteps,
      ['Mix well.\nCook for 10 minutes.']);
  });
  test('flags nonsequential numbered steps without sorting or inventing missing steps', () => {
    const result = parse('Instructions\n2. First seen\n4. Second seen\n4. Third seen');
    assert.deepEqual(result.draft.recipeSteps, ['First seen', 'Second seen', 'Third seen']);
    assert.ok(result.warnings.includes('step-number-sequence'));
  });
  test('does not drop an instruction before numbered markers', () => {
    const result = parse('Instructions\nPreheat oven.\n1. Mix.\n2. Bake.');
    assert.deepEqual(result.draft.recipeSteps, ['Preheat oven.', 'Mix.', 'Bake.']);
    assert.ok(result.warnings.includes('unmarked-instruction-prefix'));
  });
  test('detects a second ingredient section after preparation instead of merging recipes', () => {
    const result = parse('Ingredients\n1 egg\nInstructions\n1. Mix.\nIngredients\n2 apples\nInstructions\n1. Slice.');
    assert.deepEqual(result.draft.recipeSteps, ['Mix.']);
    assert.equal(result.draft.recipeIngredients.length, 1);
    assert.ok(result.warnings.includes('multiple-recipe-sections'));
  });
  test('reads Spanish and English servings from explicit labels', () => {
    assert.equal(parse('Raciones: 6\nIngredientes\n2 huevos\nPreparación\nMezclar.').draft.recipeServings, '6');
    assert.equal(parse('Ingredients for 8 servings\n2 eggs\nMethod\nMix.').draft.recipeServings, '8');
    assert.equal(parse('Für 3 Personen\nZutaten\n2 Eier\nAnleitung\nMischen.').draft.recipeServings, '3');
  });
  test('keeps absent, approximate, ranged and conflicting serving counts unknown', () => {
    for (const label of ['', 'Servings: 2–4', 'Portionen: ca. 4', 'Raciones: 0', 'Servings: 2.5', 'Servings: 9007199254740992', 'Portionen: 4\nFür 6 Personen']) {
      assert.equal(parse(`${label}\nZutaten\n2 Eier\nZubereitung\nMischen.`).draft.recipeServings, '');
    }
    assert.ok(parse('Portionen: 4\nFür 6 Personen').warnings.includes('ambiguous-servings'));
  });
  test('does not derive servings from freezer quantities or instruction prose', () => {
    assert.equal(parse('Instructions\n1. Serve 4 portions.\n2. Chill.').draft.recipeServings, '');
  });
  test('reads explicit minute and hour durations without deriving a total', () => {
    assert.deepEqual(parse('Vorbereitungszeit: 15 Min.\nKochzeit: 1 Std. 20 Min.\nZubereitung\nKochen.').times, times(15, 80));
    assert.deepEqual(parse('Prep time: 10 minutes\nCook time: 1 h 5 min\nTotal time: 1 hour 15 minutes').times, times(10, 65, 75));
    assert.deepEqual(parse('Tiempo de preparación: 20 minutos\nTiempo de cocción: 1 hora 30 minutos\nTiempo total: 110 min').times, times(20, 90, 110));
  });
  test('rejects ambiguous time values and conflicting repeated labels', () => {
    const result = parse('Prep time: 10–15 min\nCook time: 00:30\nTotal time: 20 min\nTotal time: 30 min');
    assert.deepEqual(result.times, times());
    assert.ok(result.warnings.includes('ambiguous-prepMinutes'));
    assert.ok(result.warnings.includes('ambiguous-cookMinutes'));
    assert.ok(result.warnings.includes('ambiguous-totalMinutes'));
  });
  test('does not treat a duration inside a preparation step as metadata', () => {
    const result = parse('Instructions\n1. Cook 15 minutes.\n2. Let rest for an hour.');
    assert.deepEqual(result.times, times());
  });
  test('keeps ingredient warnings and original input available for review', () => {
    const result = parse('Ingredientes\n1.000 g harina\nPreparación\nMezclar.');
    assert.equal(result.ingredientLines[0].source, '1.000 g harina');
    assert.ok(result.ingredientLines[0].warnings.includes('ambiguous-number'));
    assert.deepEqual(parse('Ingredientes\n1.000 g harina\nPreparación\nMezclar.', { locale: 'es' }).draft.recipeIngredients,
      [{ name: 'harina', qty: '1000', unit: 'g' }]);
  });
  test('produces the existing editor contract without adding inventory fields', () => {
    const result = parse('Title: Test soup\nServings: 4\nIngredients\n½ l water\nSalt\nInstructions\n1. Mix.');
    assert.deepEqual(serializeRecipeDetails(result.draft), { recipeServings: 4, recipeSteps: ['Mix.'], recipeIngredients: [
      { name: 'water', qty: 0.5, unit: 'l' }, { name: 'Salt', qty: null, unit: '' }
    ] });
    assert.equal(result.titleCandidate, 'Test soup');
  });
  test('does not mistake ingredient subgroup headings for serving metadata', () => {
    const result = parse('Zutaten\nFür die Sauce:\n2 EL Öl\nFür den Teig:\n1 kg Mehl\nZubereitung\nMischen.');
    assert.deepEqual(result.ingredientLines.filter(row => row.ingredient === null).map(row => row.source), ['Für die Sauce:', 'Für den Teig:']);
    assert.ok(!result.warnings.includes('ambiguous-servings'));
  });
  test('recognizes metadata without spacing after the colon and does not add it to ingredients', () => {
    const result = parse('Zutaten\nPortionen:4\nKochzeit:30 min\n2 Eier\nZubereitung\nMischen.');
    assert.equal(result.draft.recipeServings, '4');
    assert.equal(result.times.cookMinutes, 30);
    assert.deepEqual(result.draft.recipeIngredients, [{ name: 'Eier', qty: '2', unit: '' }]);
  });
  test('keeps the ambiguous German preparation-duration label available for review', () => {
    const result = parse('Zubereitungszeit:20 Min.\nZutaten\n2 Eier\nZubereitung\nMischen.');
    assert.deepEqual(result.times, times());
    assert.ok(result.warnings.includes('ambiguous-duration-label'));
    assert.deepEqual(result.metadataLines, [{ field: 'duration', source: 'Zubereitungszeit:20 Min.' }]);
  });
  test('returns an empty draft for absent text, with review warnings', () => {
    const result = parse(null);
    assert.deepEqual(result.draft, { recipeServings: '', recipeIngredients: [], recipeSteps: [] });
    assert.equal(result.sourceText, '');
    assert.ok(result.warnings.includes('missing-instruction-heading'));
  });
});
