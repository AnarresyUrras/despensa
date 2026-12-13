import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { recognizeReceipt } from '../../src/services/receipts/ocrService.js';

const photo = new Blob(['fictional image']);
const responses = [
  { text: 'NORMA\nMilch 1,49 €\nSumme 1,49 €', confidence: 95 },
  { text: 'NORMA\nBrot 2,19 €', confidence: 65 },
  { text: 'NORMA\nKäse 3,29 €\nSumme 3,29 €', confidence: 80 }
];

function run(options = {}, readings = responses) {
  const modes = [];
  let terminated = 0;
  const enhanced = new Blob(['enhanced']);
  const worker = {
    async setParameters(params) { modes.push(params.tessedit_pageseg_mode); },
    async recognize() {
      const value = readings[modes.length - 1];
      if (value instanceof Error) throw value;
      return { data: value };
    },
    async terminate() { terminated++; }
  };
  const promise = recognizeReceipt(photo, {
    strategy: 'advanced', prepare: async () => photo,
    preprocess: async () => enhanced,
    loadEngine: async () => ({ createWorker: async () => worker }), ...options
  });
  return { promise, modes, get terminated() { return terminated; } };
}

describe('explicit OCR candidate comparison', () => {
  it('collects all three full-page candidates even when the first is reconciled', async () => {
    const attempt = run({ collectCandidates: true });
    const result = await attempt.promise;
    assert.deepEqual(attempt.modes, ['6', '4', '3']);
    assert.deepEqual(result.candidates.map(({ mode, source, result }) => [mode, source, result.text]), [
      ['6', 'full-frame', responses[0].text], ['4', 'enhanced', responses[1].text], ['3', 'full-frame', responses[2].text]
    ]);
    assert.equal(result.text, responses[0].text);
    assert.equal(attempt.terminated, 1);
    assert.ok(result.candidates.every(candidate => !Object.hasOwn(candidate, 'image')));
  });

  it('keeps the normal advanced strategy unchanged when not requested', async () => {
    const attempt = run();
    const result = await attempt.promise;
    assert.deepEqual(attempt.modes, ['6']);
    assert.deepEqual(result, responses[0]);
  });

  it('does not expose failed or empty alternatives', async () => {
    const attempt = run({ collectCandidates: true }, [responses[0], new Error('failed'), { text: ' ', confidence: 0 }]);
    const result = await attempt.promise;
    assert.deepEqual(attempt.modes, ['6', '4', '3']);
    assert.deepEqual(result.candidates.map(candidate => candidate.mode), ['6']);
  });

  it('does not alter fast recognition when candidate collection is not requested', async () => {
    const attempt = run({ strategy: 'fast' });
    assert.deepEqual(await attempt.promise, responses[0]);
    assert.deepEqual(attempt.modes, ['6']);
  });

  it('does not return partial candidates after cancellation', async () => {
    const controller = new AbortController();
    const attempt = run({ collectCandidates: true, signal: controller.signal, preprocess: async () => { controller.abort(); return null; } });
    await assert.rejects(attempt.promise, { name: 'AbortError' });
    assert.equal(attempt.terminated, 1);
  });
});
