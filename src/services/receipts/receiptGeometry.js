const MAX_DETECTION_PIXELS = 512 * 512;
const MAX_WARP_PIXELS = 4_000_000;

function validImage({ width, height, data }, limit) {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 1 && height > 1 &&
    width * height <= limit && data?.length === width * height * 4;
}

function polygonArea(corners) {
  return Math.abs(corners.reduce((sum, [x, y], i) => {
    const [nx, ny] = corners[(i + 1) % 4];
    return sum + x * ny - y * nx;
  }, 0)) / 2;
}

function convex(corners) {
  return corners.every(([x, y], i) => {
    const [bx, by] = corners[(i + 1) % 4];
    const [cx, cy] = corners[(i + 2) % 4];
    return (bx - x) * (cy - by) - (by - y) * (cx - bx) > 0;
  });
}

// A deliberately conservative detector for light paper on a dark background.
// A rejected candidate is not an error: the full photo remains available.
export function detectReceiptCorners(image) {
  if (!image || !validImage(image, MAX_DETECTION_PIXELS)) return null;
  const { width, height, data } = image;
  const gray = new Uint8Array(width * height);
  const border = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const i = p * 4;
      gray[p] = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) border.push(gray[p]);
    }
  }
  border.sort((a, b) => a - b);
  const background = border[Math.floor(border.length * 0.9)];
  if (background > 170) return null;
  const threshold = Math.max(145, background + 55);
  const mask = Uint8Array.from(gray, value => Number(value >= threshold));
  const queue = new Int32Array(mask.length);
  let best = null;
  let secondSize = 0;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start]) continue;
    mask[start] = 0;
    queue[0] = start;
    let size = 1;
    const extrema = [Infinity, -Infinity, -Infinity, Infinity];
    const corners = [];
    let touchesEdge = false;
    for (let head = 0; head < size; head++) {
      const p = queue[head];
      const x = p % width;
      const y = Math.floor(p / width);
      if (x < 3 || y < 3 || x >= width - 3 || y >= height - 3) touchesEdge = true;
      const values = [x + y, x - y, x + y, x - y];
      for (let i = 0; i < 4; i++) {
        if ((i === 0 || i === 3) ? values[i] < extrema[i] : values[i] > extrema[i]) {
          extrema[i] = values[i];
          corners[i] = [x, y];
        }
      }
      const neighbors = [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1,
        y > 0 ? p - width : -1, y < height - 1 ? p + width : -1];
      for (const neighbor of neighbors) {
        if (neighbor >= 0 && mask[neighbor]) {
          mask[neighbor] = 0;
          queue[size++] = neighbor;
        }
      }
    }
    if (!best || size > best.size) {
      secondSize = best?.size ?? 0;
      best = { size, corners, touchesEdge };
    } else secondSize = Math.max(secondSize, size);
  }
  if (!best || best.touchesEdge || best.size < mask.length * 0.1 || secondSize > best.size * 0.2) return null;
  const { corners } = best;
  if (!convex(corners)) return null;
  const area = polygonArea(corners);
  if (area < mask.length * 0.1 || best.size / area < 0.68 || best.size / area > 1.15) return null;
  const length = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const top = length(corners[0], corners[1]);
  const bottom = length(corners[3], corners[2]);
  const left = length(corners[0], corners[3]);
  const right = length(corners[1], corners[2]);
  if (Math.min(top, bottom) < width * 0.15 || Math.min(left, right) < height * 0.4 ||
      (left + right) / (top + bottom) < 1.25 || Math.max(top, bottom) / Math.min(top, bottom) > 2 ||
      Math.max(left, right) / Math.min(left, right) > 1.25) return null;
  // Fingers, shadows and torn edges can make an extreme point look like a
  // corner. Reject sharply diverging opposing edges rather than clipping text.
  const edgeAngle = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);
  if (Math.abs(edgeAngle(corners[0], corners[1]) - edgeAngle(corners[3], corners[2])) > 0.25 ||
      Math.abs(edgeAngle(corners[0], corners[3]) - edgeAngle(corners[1], corners[2])) > 0.35) return null;
  return corners;
}

// Inverse projective mapping from output coordinates to the source quadrilateral.
// Bilinear interpolation preserves intermediate tones instead of thresholding text.
export function rectifyReceiptPixels(image, corners, width, height) {
  if (!validImage(image, MAX_WARP_PIXELS) || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
      width < 2 || height < 2 || width * height > MAX_WARP_PIXELS || Math.max(width, height) > 4096 ||
      !Array.isArray(corners) || corners.length !== 4 || !corners.every(point => Array.isArray(point) && point.length === 2 &&
        point.every(Number.isFinite) && point[0] >= 0 && point[0] <= image.width - 1 && point[1] >= 0 && point[1] <= image.height - 1) ||
      !convex(corners) || polygonArea(corners) < 4) return null;
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = corners;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  const determinant = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(determinant) < 1e-8) return null;
  const g = (dx3 * dy2 - dx2 * dy3) / determinant;
  const h = (dx1 * dy3 - dx3 * dy1) / determinant;
  if (Math.min(1, 1 + g, 1 + h, 1 + g + h) < 0.1) return null;
  const a = x1 - x0 + g * x1, b = x3 - x0 + h * x3;
  const d = y1 - y0 + g * y1, e = y3 - y0 + h * y3;
  const output = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const v = y / (height - 1);
    for (let x = 0; x < width; x++) {
      const u = x / (width - 1);
      const denominator = 1 + g * u + h * v;
      const sx = Math.max(0, Math.min(image.width - 1, (a * u + b * v + x0) / denominator));
      const sy = Math.max(0, Math.min(image.height - 1, (d * u + e * v + y0) / denominator));
      const ix = Math.floor(sx), iy = Math.floor(sy);
      const fx = sx - ix, fy = sy - iy;
      const right = Math.min(ix + 1, image.width - 1), bottom = Math.min(iy + 1, image.height - 1);
      const p = (y * width + x) * 4;
      for (let c = 0; c < 4; c++) {
        output[p + c] = (image.data[(iy * image.width + ix) * 4 + c] * (1 - fx) + image.data[(iy * image.width + right) * 4 + c] * fx) * (1 - fy) +
          (image.data[(bottom * image.width + ix) * 4 + c] * (1 - fx) + image.data[(bottom * image.width + right) * 4 + c] * fx) * fy;
      }
    }
  }
  return output;
}
