export const MAX_RECEIPT_PHOTO_BYTES = 48 * 1024 * 1024;
const MAX_PIXELS = 24_000_000;
const signatures = {
  'image/jpeg': [255, 216, 255],
  'image/png': [137, 80, 78, 71, 13, 10, 26, 10]
};

function galleryError(code, message) {
  return Object.assign(new Error(message), { code });
}

async function decodeGalleryPhoto(file) {
  if (typeof globalThis.createImageBitmap === 'function') {
    const bitmap = await globalThis.createImageBitmap(file);
    try {
      return { width: bitmap.width, height: bitmap.height };
    } finally {
      bitmap.close();
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return { width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Validate without transcoding: the very same File is used for preview, OCR
// and sharing. No image content or metadata is transmitted by this service.
export async function validateReceiptGalleryPhoto(file, { decode = decodeGalleryPhoto } = {}) {
  if (!file || !Object.hasOwn(signatures, file.type)) {
    throw galleryError('FORMAT', 'Only JPEG and PNG receipts are supported');
  }
  if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > MAX_RECEIPT_PHOTO_BYTES) {
    throw galleryError('SIZE', 'Receipt photo has an invalid file size');
  }
  const signature = signatures[file.type];
  const header = new Uint8Array(await file.slice(0, signature.length).arrayBuffer());
  if (!signature.every((byte, index) => header[index] === byte)) {
    throw galleryError('FORMAT', 'Receipt photo signature does not match its format');
  }
  let dimensions;
  try {
    dimensions = await decode(file);
  } catch {
    throw galleryError('DECODE', 'Receipt photo could not be decoded');
  }
  const { width, height } = dimensions ?? {};
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
      width <= 0 || height <= 0 || width * height > MAX_PIXELS) {
    throw galleryError('DIMENSIONS', 'Receipt photo exceeds the supported pixel limit');
  }
  return file;
}
