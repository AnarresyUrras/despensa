import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorker } from 'tesseract.js';
import { recognizeReceipt as recognizeReceiptWithStrategy } from '../../src/services/receipts/ocrService.js';
import * as imagePreparation from '../../src/services/receipts/receiptImagePreprocessing.js';

const recognizeReceipt = (photo, options = {}) => recognizeReceiptWithStrategy(photo, { strategy: 'advanced', ...options });

vi.mock('tesseract.js', () => ({ createWorker: vi.fn() }));
const photo = new File(['fictional'], 'receipt.jpg', { type: 'image/jpeg' });
const bounded = new Blob(['bounded'], { type: 'image/png' });
const response = { data: { text: 'MILCH 1,49', confidence: 90 } };
const makeWorker = () => ({
  setParameters: vi.fn(async () => {}),
  recognize: vi.fn(async () => response),
  terminate: vi.fn(async () => {})
});
let advanced;
let basic;
let prepare;

beforeEach(() => {
  advanced = makeWorker();
  basic = makeWorker();
  prepare = vi.fn(async () => bounded);
  createWorker.mockReset();
  createWorker.mockResolvedValueOnce(advanced).mockResolvedValue(basic);
});

describe('receipt OCR recovery', () => {
  it('bounds the initial image without modifying the original', async () => {
    expect(await recognizeReceipt(photo, { prepare })).toEqual({ text: 'MILCH 1,49', confidence: 90 });
    expect(prepare.mock.calls[0][0]).toBe(photo);
    expect(advanced.recognize).toHaveBeenCalledWith(bounded, {}, { text: true, blocks: true });
    expect(createWorker).toHaveBeenCalledOnce();
  });

  it('uses a fresh plain-text worker if the advanced pass throws', async () => {
    advanced.recognize.mockRejectedValueOnce(new Error('Structured OCR failed'));
    expect(await recognizeReceipt(photo, { prepare })).toEqual({ text: 'MILCH 1,49', confidence: 90 });
    expect(basic.recognize).toHaveBeenCalledExactlyOnceWith(bounded);
    expect(basic.setParameters).not.toHaveBeenCalled();
    expect(advanced.terminate).toHaveBeenCalledOnce();
    expect(basic.terminate).toHaveBeenCalledOnce();
  });

  it('uses plain recognition if configuring the advanced worker fails', async () => {
    advanced.setParameters.mockRejectedValueOnce(new Error('Configuration failed'));
    expect(await recognizeReceipt(photo, { prepare })).toEqual({ text: 'MILCH 1,49', confidence: 90 });
    expect(advanced.recognize).not.toHaveBeenCalled();
    expect(basic.recognize).toHaveBeenCalledExactlyOnceWith(bounded);
  });

  it('does not discard recognized text when worker cleanup fails', async () => {
    advanced.terminate.mockRejectedValueOnce(new Error('Cleanup failed'));
    expect(await recognizeReceipt(photo, { prepare })).toEqual({ text: 'MILCH 1,49', confidence: 90 });
    expect(createWorker).toHaveBeenCalledOnce();
  });

  it('reports an initialization error without retrying the same initialization', async () => {
    createWorker.mockReset().mockRejectedValueOnce(new Error('Language unavailable'));
    await expect(recognizeReceipt(photo, { prepare })).rejects.toMatchObject({ code: 'OCR_INIT' });
    expect(createWorker).toHaveBeenCalledOnce();
  });

  it('reports a failed fallback without exposing receipt text', async () => {
    advanced.recognize.mockRejectedValueOnce(new Error('Structured OCR failed'));
    basic.recognize.mockRejectedValueOnce(new Error('Plain OCR failed'));
    await expect(recognizeReceipt(photo, { prepare })).rejects.toMatchObject({ code: 'OCR_READ' });
    expect(advanced.terminate).toHaveBeenCalledOnce();
    expect(basic.terminate).toHaveBeenCalledOnce();
  });

  it('uses a plain-text fallback after empty advanced results', async () => {
    advanced.recognize.mockResolvedValue({ data: { text: '', confidence: 0 } });
    expect(await recognizeReceipt(photo, { prepare, preprocess: async () => null })).toEqual({ text: 'MILCH 1,49', confidence: 90 });
    expect(advanced.recognize).toHaveBeenCalledTimes(3);
    expect(basic.recognize).toHaveBeenCalledExactlyOnceWith(bounded);
  });

  it('bounds a large full frame and releases temporary resources', async () => {
    const bitmap = { width: 3000, height: 4000, close: vi.fn() };
    const drawImage = vi.fn();
    let dimensions;
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }),
      toBlob: callback => { dimensions = [canvas.width, canvas.height]; callback(bounded); } };
    const api = { createImageBitmap: async () => bitmap, document: { createElement: () => canvas } };
    expect(await imagePreparation.prepareReceiptOcrInput(photo, { api })).toBe(bounded);
    expect(dimensions[0] * dimensions[1] <= 4_000_000).toBe(true);
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, ...dimensions);
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
  });

  it('keeps a small original image without allocating a canvas', async () => {
    const bitmap = { width: 800, height: 1200, close: vi.fn() };
    const createElement = vi.fn();
    const api = { createImageBitmap: async () => bitmap, document: { createElement } };
    expect(await imagePreparation.prepareReceiptOcrInput(photo, { api })).toBe(photo);
    expect(createElement).not.toHaveBeenCalled();
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it('does not start a fallback after cancellation', async () => {
    const controller = new AbortController();
    advanced.recognize.mockImplementationOnce(async () => {
      controller.abort();
      throw new Error('Canceled');
    });
    await expect(recognizeReceipt(photo, { prepare, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(createWorker).toHaveBeenCalledOnce();
  });
});
