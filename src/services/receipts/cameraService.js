const MAX_FRAME_PIXELS = 24_000_000;
const TARGET_STILL_PIXELS = 12_000_000;
const MAX_STILL_BYTES = 48 * 1024 * 1024;

async function tryCaptureStill(track, width, height, api) {
  if (typeof api.ImageCapture !== 'function' || typeof api.createImageBitmap !== 'function') return null;
  if (width * height > TARGET_STILL_PIXELS) return null;

  try {
    const scale = Math.sqrt(TARGET_STILL_PIXELS / (width * height));
    const capture = new api.ImageCapture(track);
    // Photo settings are a request: the browser can select a different size.
    const blob = await capture.takePhoto({
      imageWidth: Math.floor(width * scale),
      imageHeight: Math.floor(height * scale)
    });
    if (!blob?.size || blob.size > MAX_STILL_BYTES || blob.type !== 'image/jpeg') return null;

    const bitmap = await api.createImageBitmap(blob);
    try {
      const pixels = bitmap.width * bitmap.height;
      if (!Number.isSafeInteger(pixels) || pixels < width * height || pixels > MAX_FRAME_PIXELS) return null;
      return blob;
    } finally {
      bitmap.close();
    }
  } catch {
    // A native capture failure must not disable the existing frame workflow.
    return null;
  }
}

export async function openReceiptCamera(mediaDevices = globalThis.navigator?.mediaDevices) {
  if (typeof mediaDevices?.getUserMedia !== 'function') {
    throw new Error('Camera API unavailable');
  }
  return mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: 'environment' },
      width: { ideal: 2560 },
      height: { ideal: 1920 }
    }
  });
}

export function stopReceiptCamera(stream) {
  for (const track of stream?.getTracks() ?? []) track.stop();
}

export async function captureReceiptPhoto(
  video,
  filename,
  createCanvas = () => document.createElement('canvas'),
  api = globalThis
) {
  const width = video?.videoWidth;
  const height = video?.videoHeight;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    throw new Error('Camera frame unavailable');
  }
  if (width * height > MAX_FRAME_PIXELS) {
    throw new Error('Camera frame exceeds size limit');
  }

  const stream = video.srcObject;
  const track = stream?.getVideoTracks?.()?.[0];
  if (track?.readyState === 'live' && typeof api.ImageCapture === 'function' && typeof api.createImageBitmap === 'function') {
    const still = await tryCaptureStill(track, width, height, api);
    if (track.readyState !== 'live' || video.srcObject !== stream) {
      throw new Error('Camera stream unavailable');
    }
    if (still) return new File([still], filename, { type: still.type });
  }

  const canvas = createCanvas();
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas context unavailable');
    context.drawImage(video, 0, 0, width, height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.95));
    if (!blob?.size || blob.type !== 'image/jpeg') {
      throw new Error('Receipt photo encoding failed');
    }
    return new File([blob], filename, { type: blob.type });
  } finally {
    // Release the backing pixel buffer; the encoded original remains in the File.
    canvas.width = 0;
    canvas.height = 0;
  }
}
