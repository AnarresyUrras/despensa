import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { preprocessReceiptImage, receiptImageSize } from '../../src/services/receipts/receiptImagePreprocessing.js';
import { recognizeReceipt } from '../../src/services/receipts/ocrService.js';
import { parseReceiptOcr, shouldPreferReceiptOcr } from '../../src/domain/receipts/receiptOcrSelection.js';

const photo = new Blob(['fictional original'], { type: 'image/jpeg' });
const enhanced = new Blob(['fictional enhanced'], { type: 'image/png' });
const emptyDraft = 'FICTIONAL STORE\nLONG UNREADABLE HEADER';
const productDraft = 'BROT 1,49';
const completeDraft = 'NORMA\nBROT 1,49\nSumme 1,49';
const candidate = (text, confidence) => ({ result: { text, confidence }, receipt: parseReceiptOcr({ text, confidence }) });

async function run(responses, strategy = 'advanced') {
  const calls = [];
  let diagnostics;
  const worker = {
    async setParameters({ tessedit_pageseg_mode: mode }) { calls.push(mode); },
    async recognize() { const [text, confidence] = responses.shift() ?? [emptyDraft, 98]; return { data: { text, confidence } }; },
    async terminate() {}
  };
  const result = await recognizeReceipt(photo, {
    strategy, prepare: async file => file, preprocess: async () => enhanced,
    loadEngine: async () => ({ createWorker: async () => worker }),
    onDiagnostics: report => { diagnostics = report; }
  });
  return { calls, result, diagnostics };
}

describe('receipt OCR long receipt preparation and candidate evidence', () => {
  it('retains the existing fast pixel budget', () => {
    assert.deepEqual(receiptImageSize(1792, 3447), { width: 1442, height: 2773 });
  });

  it('preserves more original pixels in advanced long receipt preparation', () => {
    const size = receiptImageSize(1792, 3447, { enhanced: true });
    assert.ok(size.width > 1442 && size.height > 2773);
    assert.ok(size.width * size.height <= 6_000_000);
    assert.ok(size.width <= 1792 && size.height <= 3447);
  });

  it('keeps the normal budget on square photos even in advanced mode', () => {
    assert.deepEqual(receiptImageSize(3072, 3072, { enhanced: true }), { width: 2000, height: 2000 });
  });

  it('never upscales or exceeds the existing maximum side', () => {
    assert.deepEqual(receiptImageSize(400, 1200, { enhanced: true }), { width: 400, height: 1200 });
    const size = receiptImageSize(2000, 10000, { enhanced: true });
    assert.ok(size.height <= 4096 && size.width * size.height <= 6_000_000);
  });

  it('uses the enhanced budget in the actual preprocessing pipeline and releases resources', async () => {
    let closed = false;
    const bitmap = { width: 1792, height: 3447, close() { closed = true; } };
    const context = {
      drawImage() {},
      getImageData(_x, _y, width, height) {
        return { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
      },
      putImageData() {}
    };
    const canvas = { width: 0, height: 0, getContext: () => context, toBlob: callback => callback(enhanced) };
    const api = { createImageBitmap: async () => bitmap, document: { createElement: () => canvas } };
    let size;
    const output = await preprocessReceiptImage(photo, { api, onDimensions: (width, height) => { size = { width, height }; } });
    assert.equal(output, enhanced);
    assert.deepEqual(size, receiptImageSize(bitmap.width, bitmap.height, { enhanced: true }));
    assert.ok(size.width > 1442 && size.height > 2773);
    assert.equal(closed, true);
    assert.deepEqual([canvas.width, canvas.height], [0, 0]);
  });

  it('retries a high-confidence draft without merchandise only in advanced mode', async () => {
    const advanced = await run([[emptyDraft, 98], [completeDraft, 96]]);
    assert.deepEqual(advanced.calls, ['6', '4']);
    assert.equal(advanced.result.text, completeDraft);
    const fast = await run([[emptyDraft, 98]], 'fast');
    assert.deepEqual(fast.calls, ['6']);
  });

  it('tries automatic segmentation if the first two passes recover no products', async () => {
    const report = await run([[emptyDraft, 98], [emptyDraft, 99], [completeDraft, 95]]);
    assert.deepEqual(report.calls, ['6', '4', '3']);
    assert.equal(report.result.text, completeDraft);
  });

  it('does not replace a product draft with higher-confidence header noise', () => {
    assert.equal(shouldPreferReceiptOcr(candidate(productDraft, 60), candidate(emptyDraft, 99)), false);
  });

  it('prefers a first recognized product over a header-only draft without conflicting evidence', () => {
    assert.equal(shouldPreferReceiptOcr(candidate(emptyDraft, 98), candidate(productDraft, 70)), true);
  });

  it('reports commercial evidence per advanced pass without publishing raw text', async () => {
    const { diagnostics } = await run([[emptyDraft, 72], [completeDraft, 96]]);
    const passes = diagnostics.stages.filter(stage => stage.stage === 'parse');
    assert.deepEqual(passes.map(stage => stage.receiptEvidence), [
      { itemCount: 0, hasRetailer: false, hasDate: false, hasTotal: false, reconciled: false },
      { itemCount: 1, hasRetailer: true, hasDate: false, hasTotal: true, reconciled: true }
    ]);
    assert.equal(JSON.stringify(diagnostics).includes('BROT'), false);
  });
});
