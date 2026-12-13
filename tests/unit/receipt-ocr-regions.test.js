import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { recognizeReceipt } from '../../src/services/receipts/ocrService.js';

// Fictional receipt geometry. Regions must cover the whole prepared image,
// with cuts between recognized words rather than through visible rows.
const size = { width: 100, height: 300 };
const blocks = [{ paragraphs: [{ lines: [20, 50, 120, 180, 240, 270].map(y => ({
  words: [{ text: 'X', bbox: { x0: 10, y0: y, x1: 80, y1: y + 10 } }]
})) }] }];
const expected = [
  { name: 'top', rectangle: { left: 0, top: 0, width: 100, height: 90 } },
  { name: 'middle', rectangle: { left: 0, top: 90, width: 100, height: 125 } },
  { name: 'bottom', rectangle: { left: 0, top: 215, width: 100, height: 85 } }
];
const baseline = { text: 'NORMA\nMilch 1,49 €\nSumme 1,49 €', confidence: 95, blocks };
const readings = [{ text: 'NORMA', confidence: 80 }, { text: 'Brot 2,19 €', confidence: 70 }, { text: 'Summe 2,19 €', confidence: 90 }];
const photo = new Blob(['fictional original']);
const prepared = new Blob(['fictional prepared']);

function run(options = {}, regions = readings, first = baseline) {
  const calls = [];
  let terminated = 0;
  let diagnostics;
  const worker = {
    async setParameters() {},
    async recognize(image, parameters) {
      calls.push({ image, rectangle: parameters?.rectangle });
      const value = parameters?.rectangle ? regions[calls.filter(call => call.rectangle).length - 1] : first;
      if (value instanceof Error) throw value;
      if (typeof value === 'function') return value();
      return { data: value };
    },
    async terminate() { terminated++; }
  };
  const promise = recognizeReceipt(photo, {
    strategy: 'advanced', collectCandidates: true, compareRegions: true,
    prepare: async (_photo, { onDimensions }) => { onDimensions(size, size); return prepared; },
    preprocess: async () => { throw new Error('Regional mode should not enhance the image'); },
    loadEngine: async () => ({ createWorker: async () => worker }),
    onDiagnostics: report => { diagnostics = report; }, ...options
  });
  return { promise, calls, get diagnostics() { return diagnostics; }, get terminated() { return terminated; } };
}

describe('experimental regional receipt comparison', () => {
  it('uses non-overlapping rectangles covering the prepared image', async () => {
    const { planReceiptRegions } = await import('../../src/services/receipts/receiptOcrRegions.js');
    assert.deepEqual(planReceiptRegions(blocks, size), expected);
  });

  it('refuses missing dimensions, invalid coordinates and continuous text without safe gaps', async () => {
    const { planReceiptRegions } = await import('../../src/services/receipts/receiptOcrRegions.js');
    assert.equal(planReceiptRegions(blocks, null), null);
    assert.equal(planReceiptRegions([{ paragraphs: [{ lines: [{ words: [{ bbox: { x0: 0, y0: -1, x1: 40, y1: 10 } }] }] }] }], size), null);
    const continuous = [{ paragraphs: [{ lines: [{ words: [{ bbox: { x0: 0, y0: 0, x1: 50, y1: 300 } }] }] }] }];
    assert.equal(planReceiptRegions(continuous, size), null);
  });

  it('never promotes a regional candidate automatically or copies fields from the baseline', async () => {
    const attempt = run();
    const result = await attempt.promise;
    assert.equal(result.text, baseline.text);
    assert.deepEqual(attempt.calls.map(call => call.rectangle), [undefined, ...expected.map(region => region.rectangle)]);
    assert.ok(attempt.calls.every(call => call.image === prepared));
    assert.equal(result.candidates.length, 1);
    assert.equal(result.candidates[0].mode, 'regions');
    assert.equal(result.candidates[0].result.text, 'NORMA\nBrot 2,19 €\nSumme 2,19 €');
    assert.equal(attempt.diagnostics.passCount, 4);
    assert.deepEqual(attempt.diagnostics.stages.filter(stage => stage.region && stage.stage === 'recognition').map(stage => stage.region), ['top', 'middle', 'bottom']);
    assert.ok(!JSON.stringify(attempt.diagnostics).includes('Brot'));
    assert.equal(attempt.terminated, 1);
  });

  it('does not expose a partial draft if a region is empty or fails', async () => {
    for (const failed of [{ text: ' ', confidence: 0 }, new Error('private data')]) {
      const attempt = run({}, [readings[0], failed, readings[2]]);
      const result = await attempt.promise;
      assert.deepEqual(result.candidates, []);
      assert.equal(result.text, baseline.text);
      assert.equal(attempt.calls.length, 3);
      assert.equal(attempt.terminated, 1);
    }
  });

  it('keeps the baseline when geometry is unavailable', async () => {
    const attempt = run({}, readings, { ...baseline, blocks: undefined });
    assert.deepEqual((await attempt.promise).candidates, []);
    assert.equal(attempt.calls.length, 1);
  });

  it('does not expose an unfinished regional draft after cancellation', async () => {
    const controller = new AbortController();
    const attempt = run({ signal: controller.signal }, [readings[0], () => { controller.abort(); return { data: readings[1] }; }, readings[2]]);
    await assert.rejects(attempt.promise, { name: 'AbortError' });
    assert.equal(attempt.terminated, 1);
  });

  it('ignores the regional flag on fast recognition', async () => {
    const attempt = run({ strategy: 'fast' });
    const result = await attempt.promise;
    assert.equal(result.text, baseline.text);
    assert.equal(result.candidates, undefined);
    assert.equal(attempt.calls.length, 1);
  });
});
