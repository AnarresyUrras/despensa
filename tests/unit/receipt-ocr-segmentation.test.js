import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorker } from 'tesseract.js';
import { recognizeReceipt as recognizeReceiptWithStrategy } from '../../src/services/receipts/ocrService.js';

const recognizeReceipt = (photo, options = {}) => recognizeReceiptWithStrategy(photo, { strategy: 'advanced', ...options });

vi.mock('tesseract.js', () => ({ createWorker: vi.fn() }));
const original = new File(['fictional original'], 'receipt.jpg', { type: 'image/jpeg' });
const enhanced = new Blob(['fictional enhanced'], { type: 'image/png' });
const goodText = 'MUSTER MARKT\nBROT 1,49\nSUMME 1,49';
const response = (text, confidence) => ({ data: { text, confidence } });
let worker;
let preprocess;
let modes;
let reads;

beforeEach(() => {
  createWorker.mockReset();
  modes = [];
  reads = [];
  worker = {
    setParameters: vi.fn(async ({ tessedit_pageseg_mode }) => { modes.push(tessedit_pageseg_mode); }),
    recognize: vi.fn(async image => {
      reads.push([modes.at(-1), image]);
      return response(goodText, 95);
    }),
    terminate: vi.fn(async () => {})
  };
  createWorker.mockResolvedValue(worker);
  preprocess = vi.fn(async () => enhanced);
});

function queueResults(...results) {
  for (const result of results) {
    worker.recognize.mockImplementationOnce(async image => {
      reads.push([modes.at(-1), image]);
      if (result instanceof Error) throw result;
      return result;
    });
  }
}

describe('receipt OCR segmentation', () => {
  it('uses the single-block baseline and skips retries on high confidence', async () => {
    expect(await recognizeReceipt(original, { preprocess })).toEqual({ text: goodText, confidence: 95 });
    expect(reads).toEqual([['6', original]]);
    expect(preprocess).not.toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('uses single-column mode on the enhanced image when baseline confidence is low', async () => {
    queueResults(response('BR0T 1,49', 65));
    expect(await recognizeReceipt(original, { preprocess })).toEqual({ text: goodText, confidence: 95 });
    expect(reads).toEqual([['6', original], ['4', enhanced]]);
    expect(createWorker).toHaveBeenCalledOnce();
  });

  it('still tries single-column mode when preprocessing is unavailable', async () => {
    preprocess.mockResolvedValueOnce(null);
    queueResults(response('BR0T 1,49', 65));
    expect(await recognizeReceipt(original, { preprocess })).toEqual({ text: goodText, confidence: 95 });
    expect(reads).toEqual([['6', original], ['4', original]]);
  });

  it('still tries single-column mode when preprocessing throws', async () => {
    preprocess.mockRejectedValueOnce(new Error('Decode failed'));
    queueResults(response('BR0T 1,49', 65));
    expect(await recognizeReceipt(original, { preprocess })).toEqual({ text: goodText, confidence: 95 });
    expect(reads).toEqual([['6', original], ['4', original]]);
  });

  it('tries automatic segmentation on the original when both first reads are poor', async () => {
    queueResults(response('BR0T 1,49', 35), response('BR0T 1,49', 40));
    expect(await recognizeReceipt(original, { preprocess })).toEqual({ text: goodText, confidence: 95 });
    expect(reads).toEqual([['6', original], ['4', enhanced], ['3', original]]);
    expect(preprocess).toHaveBeenCalledOnce();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('never exceeds three reads even if every result is poor', async () => {
    queueResults(response('BR0T 1,49', 35), response('BR0T 1,49', 36), response('BR0T 1,49', 37));
    expect(await recognizeReceipt(original, { preprocess })).toEqual({ text: 'BR0T 1,49', confidence: 35 });
    expect(modes).toEqual(['6', '4', '3']);
    expect(worker.recognize).toHaveBeenCalledTimes(3);
  });

  it('does not replace readable text with a short high-confidence fragment', async () => {
    queueResults(response(goodText, 60), response('BROT', 99));
    expect(await recognizeReceipt(original, { preprocess })).toEqual({ text: goodText, confidence: 60 });
    expect(modes).toEqual(['6', '4']);
  });

  it('preserves a readable result if configuring an optional pass fails', async () => {
    worker.setParameters.mockImplementationOnce(async () => { modes.push('6'); }).mockRejectedValueOnce(new Error('Config failed'));
    queueResults(response(goodText, 60));
    expect(await recognizeReceipt(original, { preprocess })).toEqual({ text: goodText, confidence: 60 });
    expect(worker.recognize).toHaveBeenCalledOnce();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('cancels while setting a segmentation mode without starting recognition', async () => {
    const controller = new AbortController();
    let started;
    const ready = new Promise(resolve => { started = resolve; });
    worker.setParameters.mockImplementationOnce(() => { started(); return new Promise(() => {}); });
    const outcome = recognizeReceipt(original, { preprocess, signal: controller.signal }).then(value => ({ value }), error => ({ error }));
    await Promise.race([ready, outcome]);
    controller.abort();
    expect(await outcome).toMatchObject({ error: { name: 'AbortError' } });
    expect(worker.recognize).not.toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('rejects empty results after the bounded retries', async () => {
    queueResults(response('', 0), response('', 0), response('', 0), response('', 0));
    await expect(recognizeReceipt(original, { preprocess })).rejects.toThrow('No receipt text');
    expect(modes).toEqual(['6', '4', '3']);
    expect(worker.recognize).toHaveBeenCalledTimes(4);
    expect(worker.terminate).toHaveBeenCalledTimes(2);
  });
});
