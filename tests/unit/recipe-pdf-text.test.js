import { describe, test } from 'vitest';
import assert from 'node:assert/strict';
import { extractRecipePdfText, PDF_LIMITS } from '../../src/features/recipes/import/recipePdfText.js';

const item = (str, y = 100, hasEOL = false) => ({ str, transform: [1, 0, 0, 1, 10, y], hasEOL });
const file = (bytes = '%PDF-1.7\nfictional') => new Blob([bytes], { type: 'application/pdf' });
function engine(contents, error) {
  const calls = [];
  const document = {
    numPages: contents.length,
    async getPage(number) {
      calls.push(number);
      return {
        async getTextContent() {
          if (contents[number - 1] instanceof Error) throw contents[number - 1];
          return { items: contents[number - 1] };
        },
        cleanup() { calls.push(`cleanup:${number}`); }
      };
    }
  };
  return {
    calls,
    loadEngine: async () => ({ getDocument(options) {
      calls.push(options);
      return {
        promise: error ? Promise.reject(error) : Promise.resolve(document),
        async destroy() { calls.push('destroy'); }
      };
    } })
  };
}

describe('RECIPE-02: extract text from recipe PDFs', () => {
  test('preserves ordered pages, Unicode, explicit and positional line breaks', async () => {
    const e = engine([[item('Zutaten', 100, true), item('500 g', 80), item('Tomaten', 80, true), item('½ TL Öl', 60)], [item('Zubereitung', 100), item('Gemüse schneiden.', 80)]]);
    const result = await extractRecipePdfText(file(), e);
    assert.equal(result.status, 'text');
    assert.equal(result.text, 'Zutaten\n500 g Tomaten\n½ TL Öl\n\nZubereitung\nGemüse schneiden.');
    assert.deepEqual(result.pages.map(p => p.number), [1, 2]);
    assert.deepEqual(e.calls.slice(1), [1, 'cleanup:1', 2, 'cleanup:2', 'destroy']);
    assert.equal(e.calls[0].isEvalSupported, false);
    assert.ok(e.calls[0].data instanceof Uint8Array);
  });
  test('does not split adjacent fragments unnecessarily when spacing information is available', async () => {
    const a = { ...item('Pap', 100), width: 12, height: 10 };
    const b = { ...item('rika', 100), transform: [1, 0, 0, 1, 22, 100], width: 15, height: 10 };
    const result = await extractRecipePdfText(file(), engine([[a, b]]));
    assert.equal(result.text, 'Paprika');
  });
  test('flags textless pages without inventing instructions', async () => {
    const result = await extractRecipePdfText(file(), engine([[item('Zutaten')], [{ type: 'beginMarkedContent' }, item('   ')]]));
    assert.equal(result.status, 'partial');
    assert.equal(result.pages[1].needsOcr, true);
    assert.equal(result.text, 'Zutaten');
  });
  test('reports a wholly textless PDF', async () => {
    const result = await extractRecipePdfText(file(), engine([[]]));
    assert.equal(result.status, 'no-text');
    assert.equal(result.text, '');
  });
  test('rejects non-PDF bytes before loading the engine', async () => {
    let loaded = false;
    await assert.rejects(extractRecipePdfText(file('not a PDF'), { loadEngine: async () => { loaded = true; } }), { code: 'INVALID_PDF' });
    assert.equal(loaded, false);
  });
  test('rejects oversized inputs before reading', async () => {
    const oversized = { size: PDF_LIMITS.bytes + 1, arrayBuffer() { throw new Error('must not read'); } };
    await assert.rejects(extractRecipePdfText(oversized, engine([])), { code: 'PDF_TOO_LARGE' });
  });
  test('rejects excessive pages and releases the document', async () => {
    const e = engine(Array.from({ length: PDF_LIMITS.pages + 1 }, () => []));
    await assert.rejects(extractRecipePdfText(file(), e), { code: 'PDF_TOO_MANY_PAGES' });
    assert.equal(e.calls.at(-1), 'destroy');
    assert.equal(e.calls.length, 2);
  });
  test('reports password-protected documents and releases the loading task', async () => {
    const e = engine([], Object.assign(new Error('password'), { name: 'PasswordException' }));
    await assert.rejects(extractRecipePdfText(file(), e), { code: 'PDF_PASSWORD_REQUIRED' });
    assert.equal(e.calls.at(-1), 'destroy');
  });
  test('releases page and document on a reading error', async () => {
    const e = engine([[item('Zutaten')], new Error('broken page')]);
    await assert.rejects(extractRecipePdfText(file(), e), { code: 'PDF_READ_FAILED' });
    assert.deepEqual(e.calls.slice(1), [1, 'cleanup:1', 2, 'cleanup:2', 'destroy']);
  });
  test('rejects cancellation before loading the engine', async () => {
    const controller = new AbortController();
    controller.abort();
    const e = engine([]);
    await assert.rejects(extractRecipePdfText(file(), { ...e, signal: controller.signal }), { name: 'AbortError' });
    assert.equal(e.calls.length, 0);
  });
  test('aborts an in-flight load and destroys the task once', async () => {
    const controller = new AbortController();
    let destroys = 0;
    let rejectLoad;
    const pending = new Promise((_, reject) => { rejectLoad = reject; });
    const loadEngine = async () => ({ getDocument() {
      queueMicrotask(() => controller.abort());
      return { promise: pending, async destroy() { destroys++; rejectLoad(new Error('destroyed')); } };
    } });
    await assert.rejects(extractRecipePdfText(file(), { loadEngine, signal: controller.signal }), { name: 'AbortError' });
    assert.equal(destroys, 1);
  });
  test('rejects excessive extracted text rather than silently truncating the recipe', async () => {
    const e = engine([[item('a'.repeat(PDF_LIMITS.characters + 1))]]);
    await assert.rejects(extractRecipePdfText(file(), e), { code: 'PDF_TOO_MUCH_TEXT' });
    assert.equal(e.calls.at(-1), 'destroy');
  });
});
