import { expect, it } from 'vitest';
import { captureReceiptPhoto } from '../../src/services/receipts/cameraService.js';

function fixture({ failure, decodeFailure, width = 3000, height = 4000, blob = new Blob(['native'], { type: 'image/jpeg' }) } = {}) {
  const track = { readyState: 'live' };
  const stream = { getVideoTracks: () => [track] };
  const video = { videoWidth: 1080, videoHeight: 1920, srcObject: stream };
  const calls = { native: 0, canvas: 0, closed: 0 };
  const api = {
    ImageCapture: class {
      constructor(source) { expect(source).toBe(track); }
      async takePhoto(settings) {
        calls.native++;
        calls.settings = settings;
        if (failure) throw new Error('Native capture failed');
        return blob;
      }
    },
    async createImageBitmap(source) {
      expect(source).toBe(blob);
      if (decodeFailure) throw new Error('Invalid image');
      return { width, height, close() { calls.closed++; } };
    }
  };
  const createCanvas = () => {
    calls.canvas++;
    return {
      getContext: () => ({ drawImage() {} }),
      toBlob: callback => callback(new Blob(['frame'], { type: 'image/jpeg' }))
    };
  };
  return { track, video, calls, api, createCanvas, capture: () => captureReceiptPhoto(video, 'receipt.jpg', createCanvas, api) };
}

async function readPhoto(photo) {
  if (typeof photo.text === 'function') return photo.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(photo);
  });
}

it('prefers a native still photo and preserves the original JPEG bytes', async () => {
  const f = fixture();
  const photo = await f.capture();
  expect(photo.name).toBe('receipt.jpg');
  expect(photo.type).toBe('image/jpeg');
  expect(await readPhoto(photo)).toBe('native');
  expect(f.calls.native).toBe(1);
  expect(f.calls.canvas).toBe(0);
  expect(f.calls.closed).toBe(1);
  expect(f.calls.settings.imageWidth * f.calls.settings.imageHeight <= 12_000_000).toBe(true);
  expect(f.calls.settings.imageWidth < f.calls.settings.imageHeight).toBe(true);
});

it('uses the existing canvas fallback when the native API is unsupported', async () => {
  const f = fixture();
  delete f.api.ImageCapture;
  expect((await f.capture()).size).toBe(5);
  expect(f.calls.native).toBe(0);
  expect(f.calls.canvas).toBe(1);
});

it('falls back when the native camera rejects the request', async () => {
  const f = fixture({ failure: true });
  expect((await f.capture()).size).toBe(5);
  expect(f.calls.native).toBe(1);
  expect(f.calls.canvas).toBe(1);
});

it('rejects empty or non-JPEG native results and falls back without decoding', async () => {
  for (const blob of [new Blob([], { type: 'image/jpeg' }), new Blob(['native'], { type: 'image/png' })]) {
    const f = fixture({ blob });
    expect((await f.capture()).size).toBe(5);
    expect(f.calls.native).toBe(1);
    expect(f.calls.closed).toBe(0);
    expect(f.calls.canvas).toBe(1);
  }
});

it('falls back if the photo cannot be decoded', async () => {
  const f = fixture({ decodeFailure: true });
  expect((await f.capture()).size).toBe(5);
  expect(f.calls.native).toBe(1);
  expect(f.calls.canvas).toBe(1);
});

it('rejects a native photo above the pixel limit and closes its bitmap', async () => {
  const f = fixture({ width: 6000, height: 6000 });
  expect((await f.capture()).size).toBe(5);
  expect(f.calls.native).toBe(1);
  expect(f.calls.canvas).toBe(1);
  expect(f.calls.closed).toBe(1);
});

it('retains the frame fallback if native capture offers fewer pixels', async () => {
  const f = fixture({ width: 640, height: 480 });
  expect((await f.capture()).size).toBe(5);
  expect(f.calls.native).toBe(1);
  expect(f.calls.canvas).toBe(1);
  expect(f.calls.closed).toBe(1);
});

it('does not capture a fallback frame after the camera session is stopped', async () => {
  const f = fixture();
  f.api.ImageCapture.prototype.takePhoto = async () => {
    f.track.readyState = 'ended';
    throw new Error('Capture canceled');
  };
  let rejected = false;
  try { await f.capture(); } catch { rejected = true; }
  expect(rejected).toBe(true);
  expect(f.calls.canvas).toBe(0);
});
