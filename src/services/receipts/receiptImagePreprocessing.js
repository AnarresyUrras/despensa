import { detectReceiptCorners, rectifyReceiptPixels } from './receiptGeometry.js';

const MAX_OCR_PIXELS = 4_000_000;
const MAX_OCR_SIDE = 4096;
// Opt-in advanced pass only: keep more original detail on portrait receipts.
const MAX_LONG_RECEIPT_PIXELS = 6_000_000;
const LONG_RECEIPT_RATIO = 1.7;

export function receiptImageSize(width, height, { enhanced = false } = {}) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    throw new Error('Invalid receipt image dimensions');
  }
  const maxPixels = enhanced && height / width >= LONG_RECEIPT_RATIO ? MAX_LONG_RECEIPT_PIXELS : MAX_OCR_PIXELS;
  const scale = Math.min(1, MAX_OCR_SIDE / Math.max(width, height), Math.sqrt(maxPixels / (width * height)));
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

// Bound the full-frame input before the first OCR pass. Keep the original File
// for sharing and for optional crop detection; never replace the captured photo.
export async function prepareReceiptOcrInput(photo, { signal, api = globalThis, onDimensions } = {}) {
  signal?.throwIfAborted();
  if (typeof api.createImageBitmap !== 'function' || !api.document) return photo;
  let bitmap;
  let canvas;
  let phase = 'decode';
  try {
    bitmap = await api.createImageBitmap(photo);
    signal?.throwIfAborted();
    phase = 'dimensions';
    const { width, height } = receiptImageSize(bitmap.width, bitmap.height);
    if (width === bitmap.width && height === bitmap.height) {
      onDimensions?.({ width: bitmap.width, height: bitmap.height }, { width, height });
      return photo;
    }
    phase = 'canvas';
    canvas = api.document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas context unavailable');
    phase = 'draw';
    context.drawImage(bitmap, 0, 0, width, height);
    phase = 'encode';
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    signal?.throwIfAborted();
    if (!blob?.size || blob.type !== 'image/png') throw new Error('OCR image encoding failed');
    onDimensions?.({ width: bitmap.width, height: bitmap.height }, { width, height });
    return blob;
  } catch (cause) {
    signal?.throwIfAborted();
    const error = new Error('Receipt image preparation failed', { cause });
    error.imageFailure = phase;
    throw error;
  } finally {
    // Cleanup must not hide an error or prevent releasing the other resource.
    try { bitmap?.close(); } catch { /* Best effort cleanup. */ }
    if (canvas) {
      try { canvas.width = 0; canvas.height = 0; } catch { /* Best effort cleanup. */ }
    }
  }
}

// One cache per selected photo and review session. Cache only a completed,
// dimension-checked input, never a pending promise, failure or canceled result.
// Do not retain decoded bitmaps, canvases, or a cache across receipt sessions.
export function createReceiptOcrPreparation(photo, prepare = prepareReceiptOcrInput) {
  let cached = null;
  return async (file, options = {}) => {
    const { signal, onDimensions } = options;
    signal?.throwIfAborted();
    if (file !== photo) return prepare(file, options);
    if (cached) {
      onDimensions?.(cached.original, cached.size, true);
      return cached.input;
    }
    let dimensions = null;
    const input = await prepare(file, {
      ...options,
      onDimensions: (original, size) => { dimensions = { original, size }; }
    });
    signal?.throwIfAborted();
    if (dimensions) {
      cached = { ...dimensions, input };
      onDimensions?.(dimensions.original, dimensions.size, false);
    }
    return input;
  };
}

// Work on the temporary canvas only. Stretch robust grayscale percentiles
// instead of applying an aggressive binary threshold to faint receipt text.
export function enhanceReceiptPixels(pixels) {
  const histogram = new Uint32Array(256);
  const count = pixels.length / 4;
  if (!count) return;
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3] / 255;
    const gray = Math.round((0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2]) * alpha + 255 * (1 - alpha));
    pixels[i] = gray;
    pixels[i + 1] = gray;
    pixels[i + 2] = gray;
    pixels[i + 3] = 255;
    histogram[gray]++;
  }
  const cutoff = Math.floor(count * 0.02);
  let low = 0;
  let high = 255;
  let cumulative = 0;
  while (low < 255 && cumulative + histogram[low] <= cutoff) cumulative += histogram[low++];
  cumulative = 0;
  while (high > 0 && cumulative + histogram[high] <= cutoff) cumulative += histogram[high--];
  // Avoid amplifying noise on blank or nearly uniform photographs.
  if (high - low < 24) return;
  for (let i = 0; i < pixels.length; i += 4) {
    const gray = Math.max(0, Math.min(255, Math.round((pixels[i] - low) * 255 / (high - low))));
    pixels[i] = gray;
    pixels[i + 1] = gray;
    pixels[i + 2] = gray;
  }
}

// Detect on a small preview, then sample the original bitmap. Cropping before
// downscaling retains more pixels for the paper. Keep a margin around the edges.
function findReceiptRegion(bitmap, canvas, context) {
  const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.floor(bitmap.width * scale));
  const height = Math.max(1, Math.floor(bitmap.height * scale));
  if (Math.min(width, height) < 64) return null;
  canvas.width = width;
  canvas.height = height;
  context.drawImage(bitmap, 0, 0, width, height);
  const corners = detectReceiptCorners(context.getImageData(0, 0, width, height));
  if (!corners) return null;
  const centerX = corners.reduce((sum, point) => sum + point[0], 0) / 4;
  const centerY = corners.reduce((sum, point) => sum + point[1], 0) / 4;
  const padded = corners.map(([x, y]) => [centerX + 1.08 * (x - centerX), centerY + 1.08 * (y - centerY)]);
  if (padded.some(([x, y]) => x < 0 || y < 0 || x >= width - 1 || y >= height - 1)) return null;
  const source = padded.map(([x, y]) => [(x + 0.5) * bitmap.width / width - 0.5, (y + 0.5) * bitmap.height / height - 0.5]);
  const x = Math.max(0, Math.floor(Math.min(...source.map(point => point[0]))));
  const y = Math.max(0, Math.floor(Math.min(...source.map(point => point[1]))));
  const right = Math.min(bitmap.width, Math.ceil(Math.max(...source.map(point => point[0]))) + 1);
  const bottom = Math.min(bitmap.height, Math.ceil(Math.max(...source.map(point => point[1]))) + 1);
  return { x, y, width: right - x, height: bottom - y, corners: source };
}

function drawRectifiedImage(bitmap, canvas, context) {
  const region = findReceiptRegion(bitmap, canvas, context);
  if (!region) return null;
  const { width, height } = receiptImageSize(region.width, region.height, { enhanced: true });
  canvas.width = width;
  canvas.height = height;
  context.drawImage(bitmap, region.x, region.y, region.width, region.height, 0, 0, width, height);
  const source = context.getImageData(0, 0, width, height);
  const corners = region.corners.map(([x, y]) => [
    Math.max(0, Math.min(width - 1, (x - region.x + 0.5) * width / region.width - 0.5)),
    Math.max(0, Math.min(height - 1, (y - region.y + 0.5) * height / region.height - 0.5))
  ]);
  const length = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const outputWidth = Math.max(2, Math.floor((length(corners[0], corners[1]) + length(corners[3], corners[2])) / 2));
  const outputHeight = Math.max(2, Math.floor((length(corners[0], corners[3]) + length(corners[1], corners[2])) / 2));
  const size = receiptImageSize(outputWidth, outputHeight, { enhanced: true });
  const pixels = rectifyReceiptPixels(source, corners, size.width, size.height);
  if (!pixels) return null;
  canvas.width = size.width;
  canvas.height = size.height;
  const image = context.createImageData(size.width, size.height);
  image.data.set(pixels);
  return image;
}

export async function preprocessReceiptImage(photo, { signal, onDimensions, api = globalThis, fullFrameOnly = false } = {}) {
  signal?.throwIfAborted();
  if (typeof api.createImageBitmap !== 'function' || !api.document) return null;
  let bitmap;
  let canvas;
  let phase = 'decode';
  try {
    bitmap = await api.createImageBitmap(photo);
    signal?.throwIfAborted();
    phase = 'dimensions';
    const { width, height } = receiptImageSize(bitmap.width, bitmap.height, { enhanced: !fullFrameOnly });
    phase = 'canvas';
    canvas = api.document.createElement('canvas');
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Canvas context unavailable');
    let image = null;
    if (!fullFrameOnly) {
      try {
        image = drawRectifiedImage(bitmap, canvas, context);
      } catch {
        // Optional geometry must never prevent full-frame preprocessing.
      }
    }
    signal?.throwIfAborted();
    if (!image) {
      phase = 'canvas';
      canvas.width = width;
      canvas.height = height;
      phase = 'draw';
      context.drawImage(bitmap, 0, 0, width, height);
      phase = 'read-pixels';
      image = context.getImageData(0, 0, width, height);
    }
    phase = 'enhance';
    enhanceReceiptPixels(image.data);
    phase = 'write-pixels';
    context.putImageData(image, 0, 0);
    signal?.throwIfAborted();
    phase = 'encode';
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    signal?.throwIfAborted();
    if (!blob?.size || blob.type !== 'image/png') throw new Error('OCR image encoding failed');
    onDimensions?.(canvas.width, canvas.height);
    return blob;
  } catch (cause) {
    signal?.throwIfAborted();
    const error = new Error('Receipt image enhancement failed', { cause });
    error.imageFailure = phase;
    throw error;
  } finally {
    try { bitmap?.close(); } catch { /* Best effort cleanup. */ }
    if (canvas) {
      try { canvas.width = 0; canvas.height = 0; } catch { /* Best effort cleanup. */ }
    }
  }
}
