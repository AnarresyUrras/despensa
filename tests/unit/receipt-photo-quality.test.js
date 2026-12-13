import { expect, it } from 'vitest';
import { assessReceiptPixels, inspectReceiptPhoto } from '../../src/services/receipts/photoQuality.js';

function pixels(width, height, luminance) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4;
      data.set([luminance(x, y), luminance(x, y), luminance(x, y), 255], index);
    }
  }
  return { data, width, height };
}

const sharp = pixels(64, 64, x => x % 8 < 2 ? 30 : 240);
const dimensions = { width: 1200, height: 2400 };

it('does not warn for a high-contrast sharp pattern', () => {
  expect(assessReceiptPixels(sharp, dimensions)).toEqual([]);
});

it('warns about a dark image', () => {
  expect(assessReceiptPixels(pixels(64, 64, () => 25), dimensions)).toContain('dark');
});

it('warns about low contrast without classifying a blank page as sharp text', () => {
  expect(assessReceiptPixels(pixels(64, 64, () => 230), dimensions)).toEqual(['lowContrast']);
});

it('warns about a smooth image with little fine detail', () => {
  expect(assessReceiptPixels(pixels(64, 64, x => 40 + 3 * x), dimensions)).toContain('lowDetail');
});

it('warns about low original resolution independently of contrast', () => {
  expect(assessReceiptPixels(sharp, { width: 480, height: 1000 })).toEqual(['lowResolution']);
});

it('does not classify an invalid sample', () => {
  expect(assessReceiptPixels({ data: [], width: 64, height: 64 }, dimensions)).toBeNull();
});

it('samples a bounded canvas and releases both image resources', async () => {
  let closed = 0;
  let drawn;
  const bitmap = { ...dimensions, close() { closed++; } };
  const canvas = {
    width: 0, height: 0,
    getContext() {
      return {
        drawImage(...args) { drawn = args; },
        getImageData() { return pixels(canvas.width, canvas.height, x => x % 8 < 2 ? 30 : 240); }
      };
    }
  };
  const original = {};
  let decoded;
  const result = await inspectReceiptPhoto(original, {
    api: { async createImageBitmap(photo) { decoded = photo; return bitmap; } },
    createCanvas: () => canvas
  });
  expect(decoded).toBe(original);
  expect(result).toEqual([]);
  expect(drawn).toEqual([bitmap, 0, 0, 320, 640]);
  expect([canvas.width, canvas.height, closed]).toEqual([0, 0, 1]);
});

it('returns unavailable without breaking capture when decoding is unsupported', async () => {
  expect(await inspectReceiptPhoto({}, { api: {} })).toBeNull();
  expect(await inspectReceiptPhoto({}, { api: { async createImageBitmap() { throw new Error('decode'); } } })).toBeNull();
});

it('releases the bitmap and canvas when analysis fails', async () => {
  let closed = 0;
  const canvas = { width: 0, height: 0, getContext() { throw new Error('canvas'); } };
  expect(await inspectReceiptPhoto({}, {
    api: { async createImageBitmap() { return { ...dimensions, close() { closed++; } }; } },
    createCanvas: () => canvas
  })).toBeNull();
  expect([canvas.width, canvas.height, closed]).toEqual([0, 0, 1]);
});

it('does not allocate a canvas for an oversized decoded image', async () => {
  let closed = 0;
  let allocated = 0;
  expect(await inspectReceiptPhoto({}, {
    api: { async createImageBitmap() { return { width: 8000, height: 8000, close() { closed++; } }; } },
    createCanvas: () => { allocated++; }
  })).toBeNull();
  expect([allocated, closed]).toEqual([0, 1]);
});
