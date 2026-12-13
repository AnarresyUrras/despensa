import { receiptOcrWorkerOptions } from '../../src/services/receipts/receiptOcrAssets.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { recognizeReceipt } from '../../src/services/receipts/ocrService.js';

const photo = new File(['fictional'], 'receipt.jpg', { type: 'image/jpeg' });
const result = { text: 'BROT 1,49', confidence: 95 };
let createWorker;
let loadEngine;
let worker;
let report;

beforeEach(() => {
  worker = {
    setParameters: vi.fn(async () => {}),
    recognize: vi.fn(async () => ({ data: result })),
    terminate: vi.fn(async () => {})
  };
  createWorker = vi.fn(async () => worker);
  loadEngine = vi.fn(async () => ({ createWorker }));
  report = vi.fn();
});

const run = options => recognizeReceipt(photo, {
  prepare: async () => photo, loadEngine, onDiagnostics: report, ...options
});
const stages = name => report.mock.calls[0][0].stages.filter(entry => entry.stage === name);
const networkError = () => new DOMException('private URL', 'NetworkError');

describe('receipt OCR initialization', () => {
  it('distinguishes module loading from worker creation', async () => {
    expect(await run()).toEqual(result);
    expect(loadEngine).toHaveBeenCalledOnce();
    expect(createWorker).toHaveBeenCalledExactlyOnceWith('deu', 1, receiptOcrWorkerOptions());
    expect(stages('worker-import')[0]).toMatchObject({ status: 'ok' });
    expect(stages('worker-init')[0]).toMatchObject({ status: 'ok', initAttempt: 1 });
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('reports a rejected module import without retrying it', async () => {
    loadEngine.mockRejectedValueOnce(new TypeError('private asset URL'));
    await expect(run()).rejects.toMatchObject({ code: 'OCR_INIT' });
    expect(loadEngine).toHaveBeenCalledOnce();
    expect(createWorker).not.toHaveBeenCalled();
    expect(stages('worker-import')[0]).toMatchObject({ status: 'error', initFailure: 'type' });
    expect(stages('worker-init')).toHaveLength(0);
    expect(JSON.stringify(report.mock.calls[0][0]).includes('private asset URL')).toBe(false);
  });

  it('rejects a missing worker factory as a module error', async () => {
    loadEngine.mockResolvedValueOnce({});
    await expect(run()).rejects.toMatchObject({ code: 'OCR_INIT' });
    expect(stages('worker-import')[0]).toMatchObject({ status: 'error', initFailure: 'type' });
    expect(createWorker).not.toHaveBeenCalled();
  });

  it('recovers once from an explicitly rejected network initialization', async () => {
    createWorker.mockRejectedValueOnce(networkError());
    expect(await run()).toEqual(result);
    expect(loadEngine).toHaveBeenCalledOnce();
    expect(createWorker).toHaveBeenCalledTimes(2);
    expect(stages('worker-init').map(stage => [stage.initAttempt, stage.status])).toEqual([[1, 'error'], [2, 'ok']]);
    expect(stages('worker-init')[0].initFailure).toBe('network');
    expect(worker.recognize).toHaveBeenCalledOnce();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('stops after two rejected network initializations', async () => {
    createWorker.mockRejectedValueOnce(networkError()).mockRejectedValueOnce(networkError());
    await expect(run()).rejects.toMatchObject({ code: 'OCR_INIT' });
    expect(createWorker).toHaveBeenCalledTimes(2);
    expect(stages('worker-init')).toHaveLength(2);
    expect(worker.recognize).not.toHaveBeenCalled();
    expect(JSON.stringify(report.mock.calls[0][0]).includes('private URL')).toBe(false);
  });

  it('does not retry a security failure', async () => {
    createWorker.mockRejectedValueOnce(new DOMException('private URL', 'SecurityError'));
    await expect(run()).rejects.toMatchObject({ code: 'OCR_INIT' });
    expect(createWorker).toHaveBeenCalledOnce();
    expect(stages('worker-init')[0].initFailure).toBe('security');
  });

  it('does not retry after cancellation during worker creation', async () => {
    const controller = new AbortController();
    createWorker.mockImplementationOnce(async () => { controller.abort(); throw networkError(); });
    await expect(run({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(createWorker).toHaveBeenCalledOnce();
    expect(report.mock.calls[0][0].status).toBe('aborted');
  });

  it('terminates a worker returned after cancellation during initialization', async () => {
    const controller = new AbortController();
    createWorker.mockImplementationOnce(async () => { controller.abort(); return worker; });
    await expect(run({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(worker.recognize).not.toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
});
