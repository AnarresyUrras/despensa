import { describe, test } from 'vitest';
import assert from 'node:assert/strict';
import { parseRecipeText } from '../../src/features/recipes/import/recipeTextImport.js';
import { createRecipeActions } from '../../src/features/recipes/recipeActions.js';
import { createFileStorage } from '../../src/features/sync/fileStorage.js';

const source = [
  'Fiktive Gemüsesuppe', 'Portionen: 3', 'Vorbereitungszeit: 10 Min.', 'Kochzeit: 20 Min.',
  '', 'Zutaten', '500 g Karotten', '0,5 l Wasser', '1–2 TL Öl', 'Salz nach Geschmack',
  '', 'Zubereitung', '1. Karotten waschen und schneiden.', '', '2. Mit Wasser garen.',
  '', '3. Abschmecken.', '', 'Quelle: Fictional fixture'
].join('\n');

function setup({ connected = true, durableAttachments = false, failPdfOnce = false } = {}) {
  const hid = 'fictional-household';
  const uploads = [], messages = [], writes = [];
  const data = { freezerMeals: [], stock: [{ id: 'carrots', closed: 3, opened: 1 }] };
  const ref = current => ({ current });
  const fileDraftsRef = ref(new Map());
  let fail = failPdfOnce;
  const supabase = connected ? { storage: { from: bucket => ({ upload: async (path, file) => {
    uploads.push({ bucket, path, file });
    if (fail && file.type === 'application/pdf') {
      fail = false;
      return { error: new Error('Fictional interrupted upload') };
    }
    return { error: null };
  } }) } } : null;
  const setMessage = message => messages.push(message);
  const files = createFileStorage({ supabase, household: connected ? { id: hid } : null,
    captureScope: () => ({ hid }), isCurrentScope: scope => scope.hid === hid,
    fileActionRef: ref(null), fileDraftsRef, mutationRef: ref(null), pendingAdjustmentRef: ref(null),
    logoutPendingRef: ref(null), processingRef: ref(false), retryFormsRef: ref(new Map()),
    setMealBusy: () => {}, setMessage, durableAttachments });
  const dependencies = { ...files, supabase, dataRef: ref(data), fileDraftsRef, setMessage,
    formRetry: (kind, values) => ({ kind, values }),
    update: async (mutate, onSaved, retry, _, attachments) => {
      const next = structuredClone(data);
      mutate(next);
      writes.push({ data: JSON.parse(JSON.stringify(next)), retry, attachments });
      Object.assign(data, next);
      onSaved();
      return true;
    } };
  const imported = parseRecipeText(source);
  const photo = new File(['fictional photo'], 'dish.jpg', { type: 'image/jpeg' });
  const pdf = new File(['%PDF-fictional'], 'recipe.pdf', { type: 'application/pdf' });
  const form = { name: imported.titleCandidate, recipeUrl: '', recipeText: imported.sourceText,
    recipeDetails: imported.draft, ingredients: [], photo, pdf };
  return { hid, uploads, writes, messages, data, form, imported,
    save: overrides => createRecipeActions(dependencies).createRecipe({ ...form, ...overrides }) };
}

describe('RECIPE-02: confirmed standard recipe import and attachment persistence', () => {
  test('saves corrected structured data, raw source and both scoped paths without consuming inventory', async () => {
    const { save, form, imported, hid, uploads, writes } = setup();
    assert.equal(imported.times.prepMinutes, 10);
    assert.equal(imported.times.cookMinutes, 20);
    assert.equal(writes.length, 0);
    const recipeDetails = { ...form.recipeDetails, recipeSteps: ['Corrected preparation.', ...form.recipeDetails.recipeSteps.slice(1)] };
    const id = await save({ recipeDetails });
    assert.ok(id);
    assert.equal(uploads.length, 2);
    assert.equal(writes.length, 1);
    const stored = writes[0].data.freezerMeals[0];
    assert.equal(stored.id, id);
    assert.equal(stored.recipeServings, 3);
    assert.equal(stored.recipeIngredients.length, 4);
    assert.deepEqual(stored.recipeIngredients.slice(0, 2), [{ name: 'Karotten', qty: 500, unit: 'g' }, { name: 'Wasser', qty: 0.5, unit: 'l' }]);
    assert.deepEqual(stored.recipeSteps, ['Corrected preparation.', 'Mit Wasser garen.', 'Abschmecken.']);
    assert.equal(stored.recipeText, source);
    assert.ok(stored.photoPath.startsWith(hid + '/recipes/'));
    assert.ok(stored.pdfPath.startsWith(hid + '/recipes/'));
    assert.equal(stored.photoPath, uploads[0].path);
    assert.equal(stored.pdfPath, uploads[1].path);
    assert.equal(stored.portions, 0);
    assert.deepEqual(stored.ingredients, []);
    assert.deepEqual(writes[0].data.stock, [{ id: 'carrots', closed: 3, opened: 1 }]);
  });

  test('retries an interrupted PDF upload without reuploading the successful photo', async () => {
    const { save, uploads, writes, messages } = setup({ failPdfOnce: true });
    assert.equal(await save(), null);
    assert.equal(writes.length, 0);
    assert.match(messages.at(-1), /interrupted upload/);
    const id = await save();
    assert.ok(id);
    assert.equal(uploads.filter(item => item.file.type === 'image/jpeg').length, 1);
    assert.equal(uploads.filter(item => item.file.type === 'application/pdf').length, 2);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].data.freezerMeals[0].photoPath, uploads[0].path);
  });

  test('rejects attachments without a connected household without writing a recipe', async () => {
    const { save, uploads, writes, messages } = setup({ connected: false });
    assert.equal(await save(), null);
    assert.equal(uploads.length, 0);
    assert.equal(writes.length, 0);
    assert.match(messages.at(-1), /Haushalt verbunden/);
  });

  test('validates both attachments before uploading either one', async () => {
    const { save, uploads, writes, messages } = setup();
    assert.equal(await save({ pdf: { type: 'application/pdf', size: 16 * 1024 * 1024 } }), null);
    assert.equal(uploads.length, 0);
    assert.equal(writes.length, 0);
    assert.match(messages.at(-1), /15 MB/);
  });

  test('hands both verified attachments and structured data to the durable mutation path', async () => {
    const { save, uploads, writes, hid } = setup({ durableAttachments: true });
    assert.ok(await save());
    assert.equal(uploads.length, 0);
    assert.equal(writes.length, 1);
    const { attachments, data } = writes[0];
    const meal = data.freezerMeals[0];
    assert.equal(attachments.length, 2);
    for (const attachment of attachments) {
      assert.ok(attachment.path.startsWith(hid + '/recipes/'));
      assert.match(attachment.sha256, /^[a-f0-9]{64}$/);
      assert.equal(meal[attachment.kind + 'Path'], attachment.path);
    }
    assert.equal(meal.recipeSteps.length, 3);
    assert.equal(meal.recipeIngredients.length, 4);
    assert.equal(meal.portions, 0);
  });
});
