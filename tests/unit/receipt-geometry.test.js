import { describe, expect, it } from 'vitest';
import { detectReceiptCorners, rectifyReceiptPixels } from '../../src/services/receipts/receiptGeometry.js';

// Synthetic paper silhouettes. No real receipt or household data.
function image(width, height, luminance) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = luminance(x, y);
      data.set([value, value, value, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

const rectangle = image(100, 160, (x, y) => x >= 30 && x <= 70 && y >= 15 && y <= 145 ? 230 : 35);

describe('conservative receipt geometry', () => {
  it('detects an isolated upright receipt', () => {
    expect(detectReceiptCorners(rectangle)).toEqual([[30, 15], [70, 15], [70, 145], [30, 145]]);
  });

  it('detects a trapezoid with a wider bottom edge', () => {
    const trapezoid = image(100, 160, (x, y) => y >= 20 && y <= 140 && x >= 35 - (y - 20) / 12 && x <= 65 + (y - 20) / 12 ? 235 : 30);
    expect(detectReceiptCorners(trapezoid)).toEqual([[35, 20], [65, 20], [75, 140], [25, 140]]);
  });

  it('ignores dark text inside the paper', () => {
    const printed = image(100, 160, (x, y) => x >= 30 && x <= 70 && y >= 15 && y <= 145 && !(x >= 36 && x <= 64 && y % 9 === 0) ? 230 : 35);
    expect(detectReceiptCorners(printed)).toEqual(detectReceiptCorners(rectangle));
  });

  it('rejects paper touching the image edge', () => {
    expect(detectReceiptCorners(image(100, 160, (x, y) => x >= 30 && x <= 70 && y <= 145 ? 230 : 35))).toBeNull();
  });

  it('rejects a uniform image and a low-contrast background', () => {
    expect(detectReceiptCorners(image(100, 160, () => 230))).toBeNull();
    expect(detectReceiptCorners(image(100, 160, (x, y) => x >= 30 && x <= 70 && y >= 15 && y <= 145 ? 220 : 195))).toBeNull();
  });

  it('rejects a sharply slanted lower edge instead of cutting off the receipt', () => {
    const obscured = image(100, 160, (x, y) => x >= 30 && x <= 70 && y >= 15 && y <= 145 - (x - 30) * 0.7 ? 230 : 35);
    expect(detectReceiptCorners(obscured)).toBeNull();
  });

  it('rejects competing paper-like regions', () => {
    const multiple = image(160, 160, (x, y) => y >= 15 && y <= 145 && ((x >= 15 && x <= 55) || (x >= 95 && x <= 135)) ? 235 : 35);
    expect(detectReceiptCorners(multiple)).toBeNull();
  });

  it('rejects tiny objects and invalid image dimensions', () => {
    expect(detectReceiptCorners(image(100, 160, (x, y) => x >= 40 && x <= 45 && y >= 50 && y <= 70 ? 230 : 35))).toBeNull();
    expect(detectReceiptCorners({ width: 100, height: 160, data: new Uint8ClampedArray(4) })).toBeNull();
  });

  it('rectifies a rectangle without modifying its original pixels', () => {
    const source = image(10, 10, (x, y) => x * 10 + y);
    const before = source.data.slice();
    const output = rectifyReceiptPixels(source, [[2, 2], [7, 2], [7, 7], [2, 7]], 6, 6);
    expect(output[0]).toBe(22);
    expect(output[(6 * 6 - 1) * 4]).toBe(77);
    expect(source.data).toEqual(before);
  });

  it('maps all four trapezoid corners to the output corners', () => {
    const source = image(10, 10, (x, y) => x * 10 + y);
    const output = rectifyReceiptPixels(source, [[3, 2], [6, 2], [8, 8], [1, 8]], 5, 7);
    expect([output[0], output[16], output[120], output[136]]).toEqual([32, 62, 18, 88]);
  });

  it('rejects degenerate geometry and oversized output', () => {
    expect(rectifyReceiptPixels(rectangle, [[30, 15], [30, 15], [70, 145], [30, 145]], 20, 40)).toBeNull();
    expect(rectifyReceiptPixels(rectangle, detectReceiptCorners(rectangle), 5000, 5000)).toBeNull();
  });
});
