import { describe, test } from 'vitest';
import assert from 'node:assert/strict';
import { createRecipePdfImport } from '../../src/features/recipes/import/recipePdfImport.js';

const source = 'Soup\nIngredients for 4 servings\n500 g tomatoes\nInstructions\n1. Chop.\n2. Cook.';
const file = name => ({ name });
const result = (text = source, status = 'text') => ({ text, status, pages: [] });
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
function setup(extract = async () => result()) {
  const states = [];
  const task = createRecipePdfImport({ extract, onChange: state => states.push(state) });
  return { task, states, current: () => states.at(-1) };
}

describe('RECIPE-02: automatic PDF import lifecycle', () => {
  test('prepares an editable draft with no implicit acceptance or inventory changes', async () => {
    const { task, current } = setup();
    const reading = task.select(file('soup.pdf'));
    assert.equal(current().status, 'reading');
    assert.equal(task.accept(), null);
    await reading;
    assert.equal(current().status, 'review');
    assert.deepEqual(current().result.draft, { recipeServings: '4', recipeIngredients: [{ name: 'tomatoes', qty: '500', unit: 'g' }], recipeSteps: ['Chop.', 'Cook.'] });
    assert.equal(current().result.sourceText, source);
    assert.equal(task.accept().titleCandidate, 'Soup');
    assert.equal(current().status, 'accepted');
    assert.equal(task.accept(), null);
  });
  test('keeps extracted text from mixed scanned documents and warns about missing pages', async () => {
    const { task, current } = setup(async () => result(source, 'partial'));
    await task.select(file('mixed.pdf'));
    assert.equal(current().status, 'review');
    assert.ok(current().result.warnings.includes('partial-pdf'));
  });
  test('offers explicit manual fallback for scans with no selectable text', async () => {
    const { task, current } = setup(async () => result('', 'no-text'));
    await task.select(file('scan.pdf'));
    assert.equal(current().status, 'error');
    assert.equal(current().errorCode, 'PDF_NO_TEXT');
    task.skip();
    assert.equal(current().status, 'skipped');
  });
  test('ignores a stale successful extraction after replacing the PDF', async () => {
    const old = deferred();
    let signal;
    const { task, current } = setup((selected, options) => {
      if (selected.name === 'old.pdf') { signal = options.signal; return old.promise; }
      return Promise.resolve(result(source.replace('Soup', 'New soup')));
    });
    const first = task.select(file('old.pdf'));
    await task.select(file('new.pdf'));
    assert.equal(signal.aborted, true);
    old.resolve(result());
    await first;
    assert.equal(current().result.titleCandidate, 'New soup');
  });
  test('ignores stale errors after a replacement succeeds', async () => {
    const old = deferred();
    const { task, current } = setup(selected => selected.name === 'old.pdf' ? old.promise : Promise.resolve(result()));
    const first = task.select(file('old.pdf'));
    await task.select(file('new.pdf'));
    old.reject(new Error('stale'));
    await first;
    assert.equal(current().status, 'review');
  });
  test('skipping an active analysis prevents any later result from replacing the manual draft', async () => {
    const pending = deferred();
    let signal;
    const { task, current } = setup((_, options) => { signal = options.signal; return pending.promise; });
    const reading = task.select(file('soup.pdf'));
    task.skip();
    assert.equal(signal.aborted, true);
    pending.resolve(result());
    await reading;
    assert.equal(current().status, 'skipped');
    assert.equal(task.accept(), null);
  });
  test('removing the selected file resets the review and rejects late results', async () => {
    const pending = deferred();
    const { task, current } = setup(() => pending.promise);
    const reading = task.select(file('soup.pdf'));
    await task.select(null);
    pending.resolve(result());
    await reading;
    assert.equal(current().status, 'idle');
  });
  test('unmount cleanup aborts without sending further state updates', async () => {
    const pending = deferred();
    let signal;
    const { task, states } = setup((_, options) => { signal = options.signal; return pending.promise; });
    const reading = task.select(file('soup.pdf'));
    task.dispose();
    assert.equal(signal.aborted, true);
    pending.resolve(result());
    await reading;
    assert.equal(states.length, 1);
  });
  test('reports read failures without exposing internal exception text', async () => {
    const { task, current } = setup(async () => { throw Object.assign(new Error('private data'), { code: 'PDF_PASSWORD_REQUIRED' }); });
    await task.select(file('locked.pdf'));
    assert.deepEqual(current(), { status: 'error', errorCode: 'PDF_PASSWORD_REQUIRED' });
  });
});
