import { describe, expect, it, vi } from 'vitest';
import {
  openReceiptCamera,
  stopReceiptCamera,
  captureReceiptPhoto
} from '../../src/services/receipts/cameraService.js';

function videoFrame(width = 1920, height = 1080) {
  return { videoWidth: width, videoHeight: height };
}

function canvasFixture({ blob = new Blob(['fictional-image'], { type: 'image/jpeg' }), context = true } = {}) {
  const drawImage = vi.fn();
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => context ? { drawImage } : null),
    toBlob: vi.fn(callback => callback(blob))
  };
  return { canvas, drawImage, createCanvas: () => canvas };
}

describe('receipt camera', () => {
  it('requests a rear-facing camera without audio', async () => {
    const stream = { getTracks: () => [] };
    const getUserMedia = vi.fn().mockResolvedValue(stream);
    await expect(openReceiptCamera({ getUserMedia })).resolves.toBe(stream);
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 2560 },
        height: { ideal: 1920 }
      }
    });
  });

  it('rejects when camera access is unavailable', async () => {
    await expect(openReceiptCamera({})).rejects.toThrow('Camera API unavailable');
  });

  it('preserves the permission denial error for the UI', async () => {
    const denial = new DOMException('Denied', 'NotAllowedError');
    const getUserMedia = vi.fn().mockRejectedValue(denial);
    await expect(openReceiptCamera({ getUserMedia })).rejects.toBe(denial);
  });

  it('stops every media track when the camera closes', () => {
    const tracks = [{ stop: vi.fn() }, { stop: vi.fn() }];
    stopReceiptCamera({ getTracks: () => tracks });
    for (const track of tracks) expect(track.stop).toHaveBeenCalledOnce();
    expect(() => stopReceiptCamera(null)).not.toThrow();
  });

  it('captures the full frame as a JPEG file without OCR preprocessing', async () => {
    const video = videoFrame();
    const { canvas, drawImage, createCanvas } = canvasFixture();
    const photo = await captureReceiptPhoto(video, 'receipt-1.jpg', createCanvas);
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
    expect(drawImage).toHaveBeenCalledWith(video, 0, 0, 1920, 1080);
    expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.95);
    expect(photo).toBeInstanceOf(File);
    expect(photo.name).toBe('receipt-1.jpg');
    expect(photo.type).toBe('image/jpeg');
    expect(photo.size).toBeGreaterThan(0);
  });

  it('preserves portrait frame dimensions', async () => {
    const { canvas, drawImage, createCanvas } = canvasFixture();
    const video = videoFrame(1080, 1920);
    drawImage.mockImplementation(() => {
      expect([canvas.width, canvas.height]).toEqual([1080, 1920]);
    });
    await captureReceiptPhoto(video, 'receipt-2.jpg', createCanvas);
    expect(drawImage).toHaveBeenCalledWith(video, 0, 0, 1080, 1920);
  });

  it('rejects capture before the camera frame is available', async () => {
    const createCanvas = vi.fn();
    await expect(captureReceiptPhoto(videoFrame(0, 0), 'receipt.jpg', createCanvas))
      .rejects.toThrow('Camera frame unavailable');
    expect(createCanvas).not.toHaveBeenCalled();
  });

  it('rejects invalid or oversized frames before allocating a canvas', async () => {
    const createCanvas = vi.fn();
    for (const video of [videoFrame(NaN, 100), videoFrame(100000, 100000)]) {
      await expect(captureReceiptPhoto(video, 'receipt.jpg', createCanvas)).rejects.toThrow();
    }
    expect(createCanvas).not.toHaveBeenCalled();
  });

  it('reports an unavailable canvas context', async () => {
    const { createCanvas } = canvasFixture({ context: false });
    await expect(captureReceiptPhoto(videoFrame(), 'receipt.jpg', createCanvas))
      .rejects.toThrow('Canvas context unavailable');
  });

  it('rejects failed or empty image encoding', async () => {
    for (const blob of [null, new Blob([], { type: 'image/jpeg' })]) {
      const { createCanvas } = canvasFixture({ blob });
      await expect(captureReceiptPhoto(videoFrame(), 'receipt.jpg', createCanvas))
        .rejects.toThrow('Receipt photo encoding failed');
    }
  });
});
