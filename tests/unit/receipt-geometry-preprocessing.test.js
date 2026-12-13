import { describe, expect, it, vi } from 'vitest';
import { preprocessReceiptImage } from '../../src/services/receipts/receiptImagePreprocessing.js';

function fixture(paper) {
  const bitmap = { width: 100, height: 160, close: vi.fn() };
  const photo = new Blob(['original'], { type: 'image/jpeg' });
  const png = new Blob(['processed'], { type: 'image/png' });
  const canvas = { width: 0, height: 0, toBlob: callback => callback(png) };
  const context = {
    drawImage: vi.fn(),
    getImageData: (_x, _y, width, height) => {
      const data = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const value = paper && x >= 30 && x <= 70 && y >= 15 && y <= 145 ? 230 : 35;
          data.set([value, value, value, 255], (y * width + x) * 4);
        }
      }
      return { width, height, data };
    },
    createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
    putImageData: vi.fn()
  };
  canvas.getContext = () => context;
  vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
  vi.stubGlobal('document', { createElement: () => canvas });
  return { bitmap, photo, png, canvas, context };
}

describe('receipt geometry preprocessing', () => {
  it('samples the original bitmap region and encodes a separate rectified image', async () => {
    const { bitmap, photo, png, canvas, context } = fixture(true);
    try {
      expect(await preprocessReceiptImage(photo)).toBe(png);
      expect(context.drawImage.mock.calls.length).toBe(2);
      expect(context.drawImage.mock.calls[1].length).toBe(9);
      const result = context.putImageData.mock.calls[0][0];
      expect(result.width < bitmap.width && result.height < bitmap.height).toBe(true);
      expect(bitmap.close.mock.calls.length).toBe(1);
      expect([canvas.width, canvas.height]).toEqual([0, 0]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('falls back to the full frame if the paper cannot be safely located', async () => {
    const { bitmap, photo, png, context } = fixture(false);
    try {
      expect(await preprocessReceiptImage(photo)).toBe(png);
      const result = context.putImageData.mock.calls[0][0];
      expect([result.width, result.height]).toEqual([bitmap.width, bitmap.height]);
      expect(context.drawImage.mock.calls.every(call => call.length === 5)).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
