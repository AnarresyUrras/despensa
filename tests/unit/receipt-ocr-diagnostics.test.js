import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorker } from 'tesseract.js';
import { recognizeReceipt as recognizeReceiptWithStrategy } from '../../src/services/receipts/ocrService.js';
import { prepareReceiptOcrInput } from '../../src/services/receipts/receiptImagePreprocessing.js';

const recognizeReceipt = (photo, options = {}) => recognizeReceiptWithStrategy(photo, { strategy: 'advanced', ...options });

vi.mock('tesseract.js', () => ({ createWorker: vi.fn() }));
const photo = new File(['private fictional image'], 'private-name.jpg', { type: 'image/jpeg' });
const response = (text = 'BROT 1,49', confidence = 95) => ({ data: { text, confidence } });
const makeWorker = () => ({
  setParameters: vi.fn(async () => {}),
  recognize: vi.fn(async () => response()),
  terminate: vi.fn(async () => {})
});
let worker;
let report;
let clock;

beforeEach(() => {
  worker = makeWorker();
  report = vi.fn();
  let tick = 0;
  clock = () => ++tick;
  createWorker.mockReset().mockResolvedValue(worker);
});

function run(options = {}) {
  return recognizeReceipt(photo, { onDiagnostics: report, clock, ...options });
}
function snapshot() { return report.mock.calls[0][0]; }
function stages(name) { return snapshot().stages.filter(entry => entry.stage === name); }

describe('receipt OCR diagnostics', () => {
  it('reports stage timings without changing the recognition result', async () => {
    expect(await run()).toEqual({ text: 'BROT 1,49', confidence: 95 });
    expect(report).toHaveBeenCalledOnce();
    expect(snapshot()).toMatchObject({ status: 'success', passCount: 1, selectedMode: '6', confidence: 95 });
    expect(snapshot().totalMs > 0).toBe(true);
    expect(snapshot().stages.every(entry => entry.ms >= 0)).toBe(true);
    expect(stages('recognition')[0]).toMatchObject({ mode: '6', source: 'full-frame', status: 'ok', confidence: 95, hasText: true });
    for (const stage of ['prepare', 'worker-init', 'parse', 'worker-cleanup']) expect(stages(stage)).toHaveLength(1);
  });

  it('reports retries, preprocessing and candidate selection', async () => {
    worker.recognize.mockResolvedValueOnce(response('BROT 1,49', 35))
      .mockResolvedValueOnce(response('BROT 1,49', 36));
    const enhanced = new Blob(['enhanced']);
    await run({ preprocess: async () => enhanced });
    expect(snapshot()).toMatchObject({ passCount: 3, selectedMode: '3', confidence: 95 });
    expect(stages('recognition').map(entry => [entry.mode, entry.source])).toEqual([['6', 'full-frame'], ['4', 'enhanced'], ['3', 'full-frame']]);
    expect(stages('preprocess')).toHaveLength(1);
    expect(stages('selection')).toHaveLength(2);
  });

  it('includes numeric OCR as a separate pass with its own mode', async () => {
    const text = 'BROT 1,49\nSUMME 1,4S';
    worker.recognize.mockResolvedValueOnce({ data: { text, confidence: 95, blocks: [{ paragraphs: [{ lines: [{ words: [
      { text: 'SUMME', bbox: { x0: 0, y0: 10, x1: 40, y1: 20 } },
      { text: '1,4S', bbox: { x0: 50, y0: 10, x1: 80, y1: 20 } }
    ] }] }] }] } }).mockResolvedValueOnce(response('1,49', 96));
    await run();
    expect(snapshot()).toMatchObject({ passCount: 2, selectedMode: '6' });
    expect(stages('recognition').map(entry => entry.mode)).toEqual(['6', '7']);
  });

  it('records a failed advanced pass and the successful fallback', async () => {
    const fallback = makeWorker();
    worker.recognize.mockRejectedValueOnce(new Error('private error text'));
    createWorker.mockResolvedValueOnce(worker).mockResolvedValueOnce(fallback);
    await run();
    expect(snapshot()).toMatchObject({ status: 'success', passCount: 2, selectedMode: 'basic' });
    expect(stages('recognition').map(entry => [entry.mode, entry.status])).toEqual([['6', 'error'], ['basic', 'ok']]);
    expect(stages('worker-init')).toHaveLength(2);
    expect(stages('worker-cleanup')).toHaveLength(2);
    expect(JSON.stringify(snapshot()).includes('private error text')).toBe(false);
  });

  it('reports initialization failures without leaking error details', async () => {
    createWorker.mockRejectedValueOnce(new Error('private error text'));
    await expect(run()).rejects.toMatchObject({ code: 'OCR_INIT' });
    expect(snapshot()).toMatchObject({ status: 'error', errorCode: 'OCR_INIT', passCount: 0 });
    expect(stages('worker-init')[0].status).toBe('error');
    expect(JSON.stringify(snapshot()).includes('private error text')).toBe(false);
  });

  it('reports a canceled request without starting OCR', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(run({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(snapshot()).toMatchObject({ status: 'aborted', passCount: 0 });
    expect(createWorker).not.toHaveBeenCalled();
  });

  it('does not expose raw text or file names', async () => {
    worker.recognize.mockResolvedValueOnce(response('PRIVATE PRODUCT 1,49'));
    await run();
    const json = JSON.stringify(snapshot());
    for (const secret of ['PRIVATE PRODUCT', 'private-name.jpg', 'private fictional image']) expect(json.includes(secret)).toBe(false);
  });

  it('does not turn a successful recognition into a failure if reporting throws', async () => {
    expect(await run({ onDiagnostics: () => { throw new Error('UI unavailable'); } })).toEqual({ text: 'BROT 1,49', confidence: 95 });
  });

  it('records actual input dimensions when preparation can decode the file', async () => {
    const api = { createImageBitmap: async () => ({ width: 800, height: 1200, close() {} }), document: {} };
    await run({ prepare: (file, options) => prepareReceiptOcrInput(file, { ...options, api }) });
    expect(snapshot()).toMatchObject({ originalSize: { width: 800, height: 1200 }, inputSize: { width: 800, height: 1200 } });
  });
});
