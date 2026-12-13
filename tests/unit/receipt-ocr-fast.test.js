import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorker } from 'tesseract.js';
import { recognizeReceipt } from '../../src/services/receipts/ocrService.js';

vi.mock('tesseract.js', () => ({ createWorker: vi.fn() }));
const photo = new File(['fictional'], 'receipt.jpg', { type: 'image/jpeg' });
const input = new Blob(['bounded'], { type: 'image/png' });
const response = (text, confidence = 95, blocks) => ({ data: { text, confidence, blocks } });
const makeWorker = () => ({
  setParameters: vi.fn(async () => {}),
  recognize: vi.fn(async () => response('BROT 1,49')),
  terminate: vi.fn(async () => {})
});
let worker;
let fallback;
let preprocess;
let report;
let prepare;

beforeEach(() => {
  worker = makeWorker();
  fallback = makeWorker();
  preprocess = vi.fn(async () => null);
  report = vi.fn();
  prepare = vi.fn(async () => input);
  createWorker.mockReset().mockResolvedValueOnce(worker).mockResolvedValue(fallback);
});

const run = (options = {}) => recognizeReceipt(photo, { prepare, preprocess, onDiagnostics: report, ...options });

describe('receipt OCR fast path', () => {
  it('returns a readable low-confidence result without additional automatic passes', async () => {
    worker.recognize.mockResolvedValueOnce(response('BROT 1,49', 25));
    expect(await run()).toEqual({ text: 'BROT 1,49', confidence: 25 });
    expect(worker.recognize).toHaveBeenCalledExactlyOnceWith(input, {}, { text: true, blocks: true });
    expect(preprocess).not.toHaveBeenCalled();
    expect(createWorker).toHaveBeenCalledOnce();
    expect(report.mock.calls[0][0]).toMatchObject({ strategy: 'fast', passCount: 1, selectedMode: '6' });
  });

  it('returns an unreconciled draft without automatic enhancement', async () => {
    const text = 'REWE\n12.12.2026\nBROT 1,49\nSUMME 3,49';
    worker.recognize.mockResolvedValueOnce(response(text));
    expect(await run()).toEqual({ text, confidence: 95 });
    expect(worker.recognize).toHaveBeenCalledOnce();
    expect(preprocess).not.toHaveBeenCalled();
  });

  it('does not perform targeted numeric OCR automatically', async () => {
    const text = 'BROT 1,49\nSUMME 1,4S';
    worker.recognize.mockResolvedValueOnce(response(text, 95, [{ paragraphs: [{ lines: [{ words: [
      { text: 'SUMME', bbox: { x0: 0, y0: 10, x1: 40, y1: 20 } },
      { text: '1,4S', bbox: { x0: 50, y0: 10, x1: 80, y1: 20 } }
    ] }] }] }]));
    expect(await run()).toEqual({ text, confidence: 95 });
    expect(worker.recognize).toHaveBeenCalledOnce();
  });

  it('uses a fresh basic worker after an empty first pass rather than enhancing', async () => {
    worker.recognize.mockResolvedValue(response('', 0));
    expect(await run()).toEqual({ text: 'BROT 1,49', confidence: 95 });
    expect(worker.recognize).toHaveBeenCalledOnce();
    expect(fallback.recognize).toHaveBeenCalledExactlyOnceWith(input);
    expect(preprocess).not.toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(fallback.terminate).toHaveBeenCalledOnce();
    expect(report.mock.calls[0][0]).toMatchObject({ strategy: 'fast', passCount: 2, selectedMode: 'basic' });
  });

  it('recovers from a failed first pass and retains the bounded input', async () => {
    worker.recognize.mockRejectedValueOnce(new Error('OCR failure'));
    expect(await run()).toEqual({ text: 'BROT 1,49', confidence: 95 });
    expect(fallback.recognize).toHaveBeenCalledExactlyOnceWith(input);
    expect(prepare).toHaveBeenCalledOnce();
    expect(report.mock.calls[0][0]).toMatchObject({ strategy: 'fast', passCount: 2 });
  });

  it('reports an empty fallback as an error without further retries', async () => {
    worker.recognize.mockResolvedValue(response('', 0));
    fallback.recognize.mockResolvedValue(response('', 0));
    await expect(run()).rejects.toMatchObject({ code: 'OCR_EMPTY' });
    expect(worker.recognize).toHaveBeenCalledOnce();
    expect(fallback.recognize).toHaveBeenCalledOnce();
    expect(report.mock.calls[0][0]).toMatchObject({ strategy: 'fast', passCount: 2, status: 'error' });
  });

  it('does not fall back after cancellation', async () => {
    const controller = new AbortController();
    worker.recognize.mockImplementationOnce(async () => { controller.abort(); return response('BROT 1,49'); });
    await expect(run({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(createWorker).toHaveBeenCalledOnce();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('retains the multi-pass strategy and tries the prepared image when enhancement returns no image', async () => {
    worker.recognize.mockResolvedValueOnce(response('BROT 1,49', 25)).mockResolvedValueOnce(response('BROT 1,49', 35));
    expect(await run({ strategy: 'advanced' })).toEqual({ text: 'BROT 1,49', confidence: 95 });
    expect(worker.recognize).toHaveBeenCalledTimes(3);
    expect(preprocess).toHaveBeenCalledTimes(2);
    expect(preprocess).toHaveBeenNthCalledWith(1, photo, expect.objectContaining({ fullFrameOnly: false }));
    expect(preprocess).toHaveBeenNthCalledWith(2, input, expect.objectContaining({ fullFrameOnly: true }));
    expect(report.mock.calls[0][0]).toMatchObject({ strategy: 'advanced', passCount: 3 });
  });
});
