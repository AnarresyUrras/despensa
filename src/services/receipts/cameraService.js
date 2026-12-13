const MAX_FRAME_PIXELS = 24_000_000;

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
  createCanvas = () => document.createElement('canvas')
) {
  const width = video?.videoWidth;
  const height = video?.videoHeight;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    throw new Error('Camera frame unavailable');
  }
  if (width * height > MAX_FRAME_PIXELS) {
    throw new Error('Camera frame exceeds size limit');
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
