import { receiptOcrWorkerOptions } from '../../src/services/receipts/receiptOcrAssets.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorker } from 'tesseract.js';
import { recognizeReceipt as recognizeReceiptWithStrategy } from '../../src/services/receipts/ocrService.js';

const recognizeReceipt = (photo, options = {}) => recognizeReceiptWithStrategy(photo, { strategy: 'advanced', ...options });

vi.mock('tesseract.js', () => ({ createWorker: vi.fn() }));
const photo = new File(['fictional'], 'receipt.jpg', { type: 'image/jpeg' });
let worker;

beforeEach(() => {
  createWorker.mockReset();
  worker = {
    setParameters: vi.fn(async () => {}),
    recognize: vi.fn(async () => ({ data: { text: ' MILCH 1,49\n', confidence: 90 } })),
    terminate: vi.fn(async () => {})
  };
  createWorker.mockResolvedValue(worker);
});

describe('receipt OCR service', () => {
  it('uses German OCR on the original file and terminates the worker', async () => {
    expect(await recognizeReceipt(photo)).toEqual({ text: 'MILCH 1,49', confidence: 90 });
    expect(createWorker).toHaveBeenCalledWith('deu', 1, receiptOcrWorkerOptions());
    expect(worker.recognize).toHaveBeenCalledWith(photo, {}, { text: true, blocks: true });
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('terminates the worker on recognition failure', async () => {
    worker.recognize.mockRejectedValueOnce(new Error('OCR failed')).mockRejectedValueOnce(new Error('OCR failed'));
    await expect(recognizeReceipt(photo)).rejects.toMatchObject({ code: 'OCR_READ' });
    expect(worker.terminate).toHaveBeenCalledTimes(2);
  });

  it('rejects empty OCR text', async () => {
    worker.recognize.mockResolvedValue({ data: { text: '  ', confidence: 0 } });
    await expect(recognizeReceipt(photo, { preprocess: async () => null })).rejects.toThrow('No receipt text');
    expect(worker.terminate).toHaveBeenCalledTimes(2);
  });

  it('does not start a worker when already canceled', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(recognizeReceipt(photo, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(createWorker).not.toHaveBeenCalled();
  });

  it('terminates a worker canceled during recognition', async () => {
    const controller = new AbortController();
    let started;
    const ready = new Promise(resolve => { started = resolve; });
    worker.recognize.mockImplementationOnce(() => { started(); return new Promise(() => {}); });
    const request = recognizeReceipt(photo, { signal: controller.signal });
    await ready;
    controller.abort();
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
});
