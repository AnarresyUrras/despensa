import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { preprocessReceiptImage } from '../../src/services/receipts/receiptImagePreprocessing.js';
import { recognizeReceipt } from '../../src/services/receipts/ocrService.js';

const photo = new Blob(['fictional original'], { type: 'image/jpeg' });
const prepared = new Blob(['fictional bounded input'], { type: 'image/png' });
const enhanced = new Blob(['fictional enhanced input'], { type: 'image/png' });
const text = 'NORMA\nBROT 1,49\nSumme 1,49';
const baseline = { data: { text, confidence: 40 } };
const improvement = { data: { text, confidence: 95 } };

async function run(preprocess, { input = prepared, strategy = 'advanced', signal } = {}) {
  const images = [];
  const reports = [];
  let terminated = 0;
  const worker = {
    async setParameters() {},
    async recognize(image) { images.push(image); return images.length === 1 ? baseline : improvement; },
    async terminate() { terminated++; }
  };
  const promise = recognizeReceipt(photo, {
    strategy, signal, preprocess, prepare: async () => input,
    loadEngine: async () => ({ createWorker: async () => worker }),
    onDiagnostics: report => reports.push(report)
  });
  return { promise, images, reports, get terminated() { return terminated; } };
}

const stages = report => report.stages.filter(stage => stage.stage === 'preprocess');

function fakeImageApi() {
  let closed = 0;
  const draws = [];
  const bitmap = { width: 100, height: 200, close() { closed++; } };
  const context = {
    drawImage(...args) { draws.push(args); },
    getImageData(_x, _y, width, height) {
      return { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
    },
    putImageData() {}
  };
  const canvas = { width: 0, height: 0, getContext: () => context, toBlob: callback => callback(enhanced) };
  const api = { createImageBitmap: async () => bitmap, document: { createElement: () => canvas } };
  return { api, bitmap, canvas, context, draws, get closed() { return closed; } };
}

describe('receipt advanced preprocessing recovery', () => {
  it('enhances the prepared image when the original cannot be decoded', async () => {
    const calls = [];
    const attempt = await run(async (file, options) => {
      calls.push([file, options.fullFrameOnly]);
      if (file === photo) throw Object.assign(new Error('private original'), { imageFailure: 'decode' });
      options.onDimensions(100, 200);
      return enhanced;
    });
    await attempt.promise;
    assert.deepEqual(calls, [[photo, false], [prepared, true]]);
    assert.deepEqual(attempt.images, [prepared, enhanced]);
    assert.deepEqual(stages(attempt.reports[0]).map(({ source, status, imageFailure, hasImage }) =>
      [source, status, imageFailure, hasImage]), [['original', 'error', 'decode', undefined], ['prepared', 'ok', undefined, true]]);
    assert.deepEqual(attempt.reports[0].enhancedSize, { width: 100, height: 200 });
    assert.equal(JSON.stringify(attempt.reports[0]).includes('private original'), false);
    assert.equal(attempt.terminated, 1);
  });

  it('tries the prepared input when optional original enhancement returns no image', async () => {
    const calls = [];
    const attempt = await run(async file => { calls.push(file); return file === photo ? null : enhanced; });
    await attempt.promise;
    assert.deepEqual(calls, [photo, prepared]);
    assert.deepEqual(stages(attempt.reports[0]).map(stage => stage.hasImage), [false, true]);
  });

  it('does not retry the same input if no separate prepared image exists', async () => {
    const calls = [];
    const attempt = await run(async file => { calls.push(file); return null; }, { input: photo });
    await attempt.promise;
    assert.deepEqual(calls, [photo]);
    assert.deepEqual(attempt.images, [photo, photo]);
  });

  it('keeps bounded full-frame recognition when both enhancements fail', async () => {
    const calls = [];
    const attempt = await run(async file => { calls.push(file); throw new Error('private failure'); });
    await attempt.promise;
    assert.deepEqual(calls, [photo, prepared]);
    assert.deepEqual(attempt.images, [prepared, prepared]);
    assert.equal(attempt.reports[0].status, 'success');
    assert.equal(attempt.reports[0].enhancedSize, null);
  });

  it('does not attempt prepared recovery after cancellation', async () => {
    const controller = new AbortController();
    const calls = [];
    const attempt = await run(async file => { calls.push(file); controller.abort(); throw new Error('canceled'); }, { signal: controller.signal });
    await assert.rejects(attempt.promise, { name: 'AbortError' });
    assert.deepEqual(calls, [photo]);
    assert.deepEqual(attempt.images, [prepared]);
    assert.equal(attempt.terminated, 1);
    assert.equal(attempt.reports[0].status, 'aborted');
  });

  it('does not enhance a readable fast result', async () => {
    const calls = [];
    const attempt = await run(async file => { calls.push(file); return enhanced; }, { strategy: 'fast' });
    await attempt.promise;
    assert.deepEqual(calls, []);
    assert.deepEqual(attempt.images, [prepared]);
  });

  it('does not enhance a second image after successful original enhancement', async () => {
    const calls = [];
    const attempt = await run(async file => { calls.push(file); return enhanced; });
    await attempt.promise;
    assert.deepEqual(calls, [photo]);
    assert.deepEqual(attempt.images, [prepared, enhanced]);
  });

  it('skips perspective processing in bounded full-frame recovery', async () => {
    const fake = fakeImageApi();
    const result = await preprocessReceiptImage(prepared, { api: fake.api, fullFrameOnly: true });
    assert.equal(result, enhanced);
    assert.equal(fake.draws.length, 1);
    assert.deepEqual(fake.draws[0], [fake.bitmap, 0, 0, 100, 200]);
    assert.equal(fake.closed, 1);
    assert.deepEqual([fake.canvas.width, fake.canvas.height], [0, 0]);
  });

  it('bounds prepared recovery to the fast pixel budget even for a long image', async () => {
    const fake = fakeImageApi();
    fake.bitmap.width = 1792;
    fake.bitmap.height = 3447;
    let size;
    await preprocessReceiptImage(prepared, { api: fake.api, fullFrameOnly: true, onDimensions: (width, height) => { size = [width, height]; } });
    assert.deepEqual(size, [1442, 2773]);
    assert.equal(fake.draws.length, 1);
  });

  it('classifies a decode failure', async () => {
    const fake = fakeImageApi();
    fake.api.createImageBitmap = async () => { throw new Error('private file'); };
    await assert.rejects(preprocessReceiptImage(photo, { api: fake.api }), { imageFailure: 'decode' });
  });

  for (const [phase, breakApi] of [
    ['dimensions', fake => { fake.bitmap.width = 0; }],
    ['canvas', fake => { fake.canvas.getContext = () => null; }],
    ['draw', fake => { fake.context.drawImage = () => { throw new Error('draw failed'); }; }],
    ['read-pixels', fake => { fake.context.getImageData = () => { throw new Error('read failed'); }; }],
    ['write-pixels', fake => { fake.context.putImageData = () => { throw new Error('write failed'); }; }],
    ['encode', fake => { fake.canvas.toBlob = callback => callback(null); }]
  ]) {
    it(`classifies ${phase} failure and releases resources`, async () => {
      const fake = fakeImageApi();
      breakApi(fake);
      await assert.rejects(preprocessReceiptImage(photo, { api: fake.api, fullFrameOnly: true }), { imageFailure: phase });
      assert.equal(fake.closed, 1);
      assert.deepEqual([fake.canvas.width, fake.canvas.height], [0, 0]);
    });
  }
});
