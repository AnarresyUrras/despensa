import { describe, expect, it, vi } from 'vitest';
import { enhanceReceiptPixels, preprocessReceiptImage, receiptImageSize } from '../../src/services/receipts/receiptImagePreprocessing.js';

describe('receipt image preprocessing', () => {
  it('does not upscale small images and caps dimensions and pixel count', () => {
    expect(receiptImageSize(800, 1200)).toEqual({ width: 800, height: 1200 });
    const scaled = receiptImageSize(4000, 6000);
    expect(scaled.width * scaled.height).toBeLessThanOrEqual(4_000_000);
    expect(scaled.width / scaled.height).toBeCloseTo(2 / 3, 2);
    expect(receiptImageSize(500, 10000).height).toBe(4096);
    expect(() => receiptImageSize(0, 5)).toThrow('Invalid receipt image');
  });

  it('stretches grayscale contrast while preserving intermediate tones', () => {
    const pixels = new Uint8ClampedArray([80, 80, 80, 255, 130, 130, 130, 255, 180, 180, 180, 255]);
    enhanceReceiptPixels(pixels);
    expect([...pixels]).toEqual([0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255]);
  });

  it('does not amplify nearly uniform pixels and composites transparency onto white', () => {
    const uniform = new Uint8ClampedArray([120, 120, 120, 255, 121, 121, 121, 255]);
    enhanceReceiptPixels(uniform);
    expect([...uniform]).toEqual([120, 120, 120, 255, 121, 121, 121, 255]);
    const transparent = new Uint8ClampedArray([0, 0, 0, 0]);
    enhanceReceiptPixels(transparent);
    expect([...transparent]).toEqual([255, 255, 255, 255]);
  });

  it('uses a separate canvas, returns a PNG and releases pixel resources', async () => {
    const photo = new File(['original'], 'receipt.jpg', { type: 'image/jpeg' });
    const png = new Blob(['enhanced'], { type: 'image/png' });
    const bitmap = { width: 2, height: 1, close: vi.fn() };
    const pixels = { data: new Uint8ClampedArray([80, 80, 80, 255, 180, 180, 180, 255]) };
    const context = { drawImage: vi.fn(), getImageData: vi.fn(() => pixels), putImageData: vi.fn() };
    const canvas = { width: 0, height: 0, getContext: vi.fn(() => context), toBlob: vi.fn(callback => callback(png)) };
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
    const createElement = vi.spyOn(document, 'createElement').mockReturnValue(canvas);
    try {
      expect(await preprocessReceiptImage(photo)).toBe(png);
      expect(globalThis.createImageBitmap).toHaveBeenCalledWith(photo);
      expect(context.putImageData).toHaveBeenCalledWith(pixels, 0, 0);
      expect(bitmap.close).toHaveBeenCalledOnce();
      expect([canvas.width, canvas.height]).toEqual([0, 0]);
    } finally {
      createElement.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('closes the bitmap if cancellation occurs during decoding', async () => {
    const controller = new AbortController();
    const bitmap = { width: 1, height: 1, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn(async () => { controller.abort(); return bitmap; }));
    try {
      await expect(preprocessReceiptImage(new Blob(), { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
      expect(bitmap.close).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
