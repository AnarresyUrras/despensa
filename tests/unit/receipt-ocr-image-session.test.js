import { describe, expect, it, vi } from 'vitest';
import * as imagePreparation from '../../src/services/receipts/receiptImagePreprocessing.js';
import { createReceiptOcrDiagnostics } from '../../src/services/receipts/ocrDiagnostics.js';

const photo = new File(['fictional'], 'receipt.jpg', { type: 'image/jpeg' });
const originalSize = { width: 3000, height: 4000 };
const inputSize = { width: 1732, height: 2309 };
const bounded = new Blob(['bounded'], { type: 'image/png' });

function preparedInput() {
  return vi.fn(async (_photo, { onDimensions }) => {
    onDimensions?.(originalSize, inputSize);
    return bounded;
  });
}

function fakeImageApi() {
  const bitmap = { ...originalSize, close: vi.fn() };
  const drawImage = vi.fn();
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }),
    toBlob: callback => callback(bounded) };
  const api = { createImageBitmap: vi.fn(async () => bitmap), document: { createElement: () => canvas } };
  return { api, bitmap, canvas, drawImage };
}

describe('receipt OCR session image preparation', () => {
  it('reuses the successful bounded image and reports dimensions on every run', async () => {
    const prepare = preparedInput();
    const session = imagePreparation.createReceiptOcrPreparation(photo, prepare);
    const first = vi.fn();
    const second = vi.fn();
    expect(await session(photo, { onDimensions: first })).toBe(bounded);
    expect(await session(photo, { onDimensions: second })).toBe(bounded);
    expect(prepare).toHaveBeenCalledOnce();
    expect(first).toHaveBeenCalledExactlyOnceWith(originalSize, inputSize, false);
    expect(second).toHaveBeenCalledExactlyOnceWith(originalSize, inputSize, true);
  });

  it('avoids repeated decoding and encoding of a successfully prepared original', async () => {
    const { api, bitmap, canvas, drawImage } = fakeImageApi();
    const session = imagePreparation.createReceiptOcrPreparation(photo,
      (file, options) => imagePreparation.prepareReceiptOcrInput(file, { ...options, api }));
    expect(await session(photo)).toBe(bounded);
    api.createImageBitmap.mockRejectedValueOnce(new Error('Second decode unavailable'));
    expect(await session(photo)).toBe(bounded);
    expect(api.createImageBitmap).toHaveBeenCalledOnce();
    expect(drawImage).toHaveBeenCalledOnce();
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
  });

  it('never shares a prepared image with another file or scan session', async () => {
    const prepare = preparedInput();
    const other = new File(['another fictional image'], photo.name, { type: photo.type });
    const session = imagePreparation.createReceiptOcrPreparation(photo, prepare);
    await session(photo);
    await session(other);
    await imagePreparation.createReceiptOcrPreparation(photo, prepare)(photo);
    expect(prepare).toHaveBeenCalledTimes(3);
    expect(prepare.mock.calls.map(([file]) => file)).toEqual([photo, other, photo]);
  });

  it('does not cache failed preparation and retries the original file', async () => {
    const prepare = preparedInput().mockRejectedValueOnce(new Error('Decode failed'));
    const session = imagePreparation.createReceiptOcrPreparation(photo, prepare);
    await expect(session(photo)).rejects.toThrow('Decode failed');
    expect(await session(photo)).toBe(bounded);
    expect(await session(photo)).toBe(bounded);
    expect(prepare).toHaveBeenCalledTimes(2);
  });

  it('does not cache a canceled preparation even when decoding finishes', async () => {
    const controller = new AbortController();
    const prepare = preparedInput().mockImplementationOnce(async (_photo, { onDimensions }) => {
      onDimensions(originalSize, inputSize);
      controller.abort();
      return bounded;
    });
    const session = imagePreparation.createReceiptOcrPreparation(photo, prepare);
    await expect(session(photo, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    await session(photo);
    expect(prepare).toHaveBeenCalledTimes(2);
    await expect(session(photo, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(prepare).toHaveBeenCalledTimes(2);
  });

  it('does not cache a pass-through image with unknown dimensions', async () => {
    const prepare = vi.fn(async file => file);
    const session = imagePreparation.createReceiptOcrPreparation(photo, prepare);
    expect(await session(photo)).toBe(photo);
    expect(await session(photo)).toBe(photo);
    expect(prepare).toHaveBeenCalledTimes(2);
  });

  it('identifies image decoding failures without exposing the underlying message', async () => {
    const { api } = fakeImageApi();
    api.createImageBitmap.mockRejectedValueOnce(new Error('private filename'));
    await expect(imagePreparation.prepareReceiptOcrInput(photo, { api })).rejects.toMatchObject({ imageFailure: 'decode' });
  });

  it('identifies invalid dimensions and releases the bitmap', async () => {
    const { api, bitmap } = fakeImageApi();
    bitmap.width = 0;
    await expect(imagePreparation.prepareReceiptOcrInput(photo, { api })).rejects.toMatchObject({ imageFailure: 'dimensions' });
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it('identifies unavailable canvas context and releases resources', async () => {
    const { api, bitmap, canvas } = fakeImageApi();
    canvas.getContext = () => null;
    await expect(imagePreparation.prepareReceiptOcrInput(photo, { api })).rejects.toMatchObject({ imageFailure: 'canvas' });
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
  });

  it('identifies drawing failure and releases resources', async () => {
    const { api, bitmap, canvas } = fakeImageApi();
    canvas.getContext = () => ({ drawImage() { throw new Error('Drawing failed'); } });
    await expect(imagePreparation.prepareReceiptOcrInput(photo, { api })).rejects.toMatchObject({ imageFailure: 'draw' });
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
  });

  it('identifies encoding failure and releases resources', async () => {
    const { api, bitmap, canvas } = fakeImageApi();
    canvas.toBlob = callback => callback(null);
    await expect(imagePreparation.prepareReceiptOcrInput(photo, { api })).rejects.toMatchObject({ imageFailure: 'encode' });
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
  });

  it('reports safe failure categories and cached input without revealing exceptions', async () => {
    const report = vi.fn();
    const diagnostics = createReceiptOcrDiagnostics(() => 0, report, 'advanced');
    diagnostics.dimensions(originalSize, inputSize, true);
    const failure = Object.assign(new Error('private filename'), { imageFailure: 'decode' });
    await expect(diagnostics.measure('prepare', async () => { throw failure; })).rejects.toThrow('private filename');
    diagnostics.finish('error', { code: 'OCR_IMAGE' });
    const snapshot = report.mock.calls[0][0];
    expect(snapshot).toMatchObject({ inputReused: true, errorCode: 'OCR_IMAGE', stages: [{ stage: 'prepare', status: 'error', imageFailure: 'decode' }] });
    expect(JSON.stringify(snapshot).includes('private filename')).toBe(false);
  });
});
