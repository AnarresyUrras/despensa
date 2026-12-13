import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorker } from 'tesseract.js';
import { recognizeReceipt as recognizeReceiptWithStrategy } from '../../src/services/receipts/ocrService.js';

const recognizeReceipt = (photo, options = {}) => recognizeReceiptWithStrategy(photo, { strategy: 'advanced', ...options });

vi.mock('tesseract.js', () => ({ createWorker: vi.fn() }));
const photo = new File(['fictional original'], 'receipt.jpg', { type: 'image/jpeg' });
const enhanced = new Blob(['fictional enhanced'], { type: 'image/png' });
const response = (text, confidence) => ({ data: { text, confidence } });
let worker;
let preprocess;

beforeEach(() => {
  createWorker.mockReset();
  worker = {
    setParameters: vi.fn(async () => {}),
    recognize: vi.fn().mockResolvedValue(response('MUSTER MARKT\nBROT 1,49\nSUMME 1,49', 95)),
    terminate: vi.fn(async () => {})
  };
  createWorker.mockResolvedValue(worker);
  preprocess = vi.fn(async () => enhanced);
});

describe('receipt OCR enhancement', () => {
  it('keeps the original pass when its confidence is high', async () => {
    expect(await recognizeReceipt(photo, { preprocess })).toMatchObject({ confidence: 95 });
    expect(preprocess).not.toHaveBeenCalled();
    expect(worker.recognize).toHaveBeenCalledExactlyOnceWith(photo, {}, { text: true, blocks: true });
  });

  it('tries a separate enhanced image on low confidence and uses the better result', async () => {
    worker.recognize.mockResolvedValueOnce(response('MUSTER\nBR0T 1,49', 55));
    expect(await recognizeReceipt(photo, { preprocess })).toEqual({ text: 'MUSTER MARKT\nBROT 1,49\nSUMME 1,49', confidence: 95 });
    expect(preprocess).toHaveBeenCalledOnce();
    expect(preprocess.mock.calls[0][0]).toBe(photo);
    expect(worker.recognize.mock.calls).toEqual([[photo, {}, { text: true, blocks: true }], [enhanced, {}, { text: true, blocks: true }]]);
    expect(createWorker).toHaveBeenCalledOnce();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('does not replace the original with a shorter high-confidence fragment', async () => {
    const text = 'MUSTER MARKT\nBROT 1,49\nMILCH 2,00\nSUMME 3,49';
    worker.recognize.mockResolvedValueOnce(response(text, 60)).mockResolvedValueOnce(response('BROT', 99));
    expect(await recognizeReceipt(photo, { preprocess })).toEqual({ text, confidence: 60 });
    expect(worker.recognize).toHaveBeenCalledTimes(2);
  });

  it('keeps the baseline when the enhanced confidence does not improve enough', async () => {
    worker.recognize.mockResolvedValueOnce(response('BROT 1,49', 70)).mockResolvedValueOnce(response('BROT 1,40', 72));
    expect(await recognizeReceipt(photo, { preprocess })).toEqual({ text: 'BROT 1,49', confidence: 70 });
    expect(worker.recognize).toHaveBeenCalledTimes(2);
  });

  it('recovers empty baseline text if the enhanced pass returns text', async () => {
    worker.recognize.mockResolvedValueOnce(response(' ', 0));
    expect(await recognizeReceipt(photo, { preprocess })).toMatchObject({ confidence: 95 });
    expect(worker.recognize).toHaveBeenCalledTimes(2);
  });

  it('tries another mode on the original if enhancement is unavailable', async () => {
    preprocess.mockResolvedValueOnce(null);
    worker.recognize.mockResolvedValueOnce(response('BROT 1,49', 60)).mockResolvedValueOnce(response('BROT 1,49', 61));
    expect(await recognizeReceipt(photo, { preprocess })).toEqual({ text: 'BROT 1,49', confidence: 60 });
    expect(preprocess).toHaveBeenCalledOnce();
    expect(worker.recognize.mock.calls).toEqual([[photo, {}, { text: true, blocks: true }], [photo, {}, { text: true, blocks: true }]]);
  });

  it('falls back when the optional enhancement fails', async () => {
    worker.recognize.mockResolvedValueOnce(response('BROT 1,49', 60)).mockRejectedValueOnce(new Error('Second pass failed'));
    expect(await recognizeReceipt(photo, { preprocess })).toEqual({ text: 'BROT 1,49', confidence: 60 });
    expect(worker.recognize).toHaveBeenCalledTimes(2);
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('cancels during preprocessing and never recognizes the enhanced image', async () => {
    const controller = new AbortController();
    let started;
    const ready = new Promise(resolve => { started = resolve; });
    let finish;
    preprocess.mockImplementationOnce(() => { started(); return new Promise(resolve => { finish = resolve; }); });
    worker.recognize.mockResolvedValueOnce(response('BROT 1,49', 60));
    const request = recognizeReceipt(photo, { preprocess, signal: controller.signal });
    // Attach the rejection handler before cancellation to avoid unhandled rejections.
    const outcome = request.then(value => ({ value }), error => ({ error }));
    await Promise.race([ready, outcome]);
    controller.abort();
    finish?.(enhanced);
    expect(await outcome).toMatchObject({ error: { name: 'AbortError' } });
    expect(worker.recognize).toHaveBeenCalledTimes(1);
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('cancels during the enhanced OCR pass and terminates the worker', async () => {
    const controller = new AbortController();
    let started;
    const ready = new Promise(resolve => { started = resolve; });
    worker.recognize.mockResolvedValueOnce(response('BROT 1,49', 60)).mockImplementationOnce(() => { started(); return new Promise(() => {}); });
    const request = recognizeReceipt(photo, { preprocess, signal: controller.signal });
    const outcome = request.then(value => ({ value }), error => ({ error }));
    await Promise.race([ready, outcome]);
    controller.abort();
    expect(await outcome).toMatchObject({ error: { name: 'AbortError' } });
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
});
