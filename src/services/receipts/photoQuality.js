const MAX_SAMPLE_SIDE = 640;
const MAX_PHOTO_PIXELS = 24_000_000;

function percentile(histogram, count, fraction) {
  const target = Math.ceil(count * fraction);
  let cumulative = 0;
  for (let value = 0; value < histogram.length; value++) {
    cumulative += histogram[value];
    if (cumulative >= target) return value;
  }
  return 255;
}

// These conservative heuristics are advisory, not a document or OCR validator.
export function assessReceiptPixels(sample, dimensions) {
  const { data, width, height } = sample;
  const count = width * height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 3 || height < 3 ||
      count > MAX_SAMPLE_SIDE ** 2 || data?.length !== count * 4) return null;

  const histogram = new Uint32Array(256);
  const gray = new Uint8Array(count);
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const offset = i * 4;
    const value = (77 * data[offset] + 150 * data[offset + 1] + 29 * data[offset + 2]) >> 8;
    gray[i] = value;
    histogram[value]++;
    sum += value;
  }
  const contrast = percentile(histogram, count, 0.98) - percentile(histogram, count, 0.02);
  const warnings = [];
  if (Math.min(dimensions.width, dimensions.height) < 700) warnings.push('lowResolution');
  if (sum / count < 65) warnings.push('dark');
  if (contrast < 35) {
    warnings.push('lowContrast');
  } else {
    let detail = 0;
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        detail += Math.abs(4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - width] - gray[i + width]);
      }
    }
    if (detail / ((height - 2) * (width - 2)) / contrast < 0.025) warnings.push('lowDetail');
  }
  return warnings;
}

export async function inspectReceiptPhoto(photo, {
  api = globalThis,
  createCanvas = () => document.createElement('canvas')
} = {}) {
  if (typeof api.createImageBitmap !== 'function') return null;
  let bitmap;
  let canvas;
  try {
    bitmap = await api.createImageBitmap(photo);
    const { width, height } = bitmap;
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 ||
        width * height > MAX_PHOTO_PIXELS) return null;
    const scale = Math.min(1, MAX_SAMPLE_SIDE / Math.max(width, height));
    canvas = createCanvas();
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return assessReceiptPixels(context.getImageData(0, 0, canvas.width, canvas.height), { width, height });
  } catch {
    // Quality analysis is optional; the original photo remains usable.
    return null;
  } finally {
    bitmap?.close();
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}
