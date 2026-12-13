import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorker } from 'tesseract.js';
import { recognizeReceipt as recognizeReceiptWithStrategy } from '../../src/services/receipts/ocrService.js';
import { parseReceiptOcr } from '../../src/domain/receipts/receiptOcrSelection.js';

const recognizeReceipt = (photo, options = {}) => recognizeReceiptWithStrategy(photo, { strategy: 'advanced', ...options });

vi.mock('tesseract.js', () => ({ createWorker: vi.fn() }));
const photo = new File(['fictional'], 'receipt.jpg', { type: 'image/jpeg' });
const enhanced = new Blob(['enhanced'], { type: 'image/png' });
const raw = 'REWE\nBROT 2,49\nSUMME EUR 2,4X';
const corrected = raw.replace('2,4X', '2,49');
const word = (text, x0, x1, y0 = 40, y1 = 60) => ({ text, bbox: { x0, x1, y0, y1 } });
const words = [word('SUMME', 10, 70), word('EUR', 100, 140), word('2,4X', 180, 240)];
const blocks = (...lines) => [{ paragraphs: [{ lines: lines.map(entries => ({ words: entries })) }] }];
const response = (text, confidence = 90, geometry = null) => ({ data: { text, confidence, blocks: geometry } });
const rectangle = { left: 180, top: 40, width: 60, height: 20 };
let worker;

beforeEach(() => {
  createWorker.mockReset();
  worker = {
    setParameters: vi.fn(async () => {}),
    recognize: vi.fn().mockResolvedValue(response(raw, 90, blocks(words))),
    terminate: vi.fn(async () => {})
  };
  createWorker.mockResolvedValue(worker);
});

describe('receipt numeric OCR', () => {
  it('reads only the damaged total token and preserves the original OCR text', async () => {
    worker.recognize.mockResolvedValueOnce(response(raw, 90, blocks(words)))
      .mockResolvedValueOnce(response('2,49', 95));
    expect(await recognizeReceipt(photo)).toEqual({ text: raw, confidence: 90, numericTotalText: corrected });
    expect(worker.setParameters).toHaveBeenCalledWith({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: '0123456789,.' });
    expect(worker.recognize).toHaveBeenCalledWith(photo, { rectangle }, { text: true });
    expect(worker.recognize).toHaveBeenCalledTimes(2);
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('uses the image belonging to the selected OCR candidate', async () => {
    worker.recognize.mockResolvedValueOnce(response(raw, 60))
      .mockResolvedValueOnce(response(raw, 95, blocks(words)))
      .mockResolvedValueOnce(response('2,49', 95));
    expect(await recognizeReceipt(photo, { preprocess: async () => enhanced })).toMatchObject({ numericTotalText: corrected });
    expect(worker.recognize).toHaveBeenCalledWith(enhanced, { rectangle }, { text: true });
  });

  it('does not re-read a valid total or a receipt without coordinates', async () => {
    worker.recognize.mockResolvedValueOnce(response(corrected, 90, blocks([words[0], words[1], word('2,49', 180, 240)])));
    expect(await recognizeReceipt(photo)).toEqual({ text: corrected, confidence: 90 });
    worker.recognize.mockResolvedValueOnce(response(raw));
    expect(await recognizeReceipt(photo)).toEqual({ text: raw, confidence: 90 });
    expect(worker.recognize).toHaveBeenCalledTimes(2);
  });

  it('rejects multiple total labels and mismatched or invalid coordinates', async () => {
    const duplicate = raw + '\nTOTAL 2,49';
    worker.recognize.mockResolvedValueOnce(response(duplicate, 90, blocks(words)));
    expect(await recognizeReceipt(photo)).toEqual({ text: duplicate, confidence: 90 });
    worker.recognize.mockResolvedValueOnce(response(raw, 90, blocks([words[0], words[1], word('2,4X', 240, 180)])));
    expect(await recognizeReceipt(photo)).toEqual({ text: raw, confidence: 90 });
    worker.recognize.mockResolvedValueOnce(response(raw, 90, blocks([words[0], words[1], word('3,4X', 180, 240)])));
    expect(await recognizeReceipt(photo)).toEqual({ text: raw, confidence: 90 });
    expect(worker.recognize).toHaveBeenCalledTimes(3);
  });

  it('does not target fiscal or payment totals', async () => {
    const text = 'REWE\nBROT 2,49\nMWST Übersicht\nSUMME EUR 2,4X';
    worker.recognize.mockResolvedValueOnce(response(text, 90, blocks(words)));
    expect(await recognizeReceipt(photo)).toEqual({ text, confidence: 90 });
    expect(worker.recognize).toHaveBeenCalledOnce();
  });

  it('rejects malformed, ambiguous or low-confidence numeric readings', async () => {
    for (const [amount, confidence] of [['2,49', 60], ['249', 99], ['2,4', 99], ['2,49 3,49', 99], ['2.49', 99], ['0,00', 99]]) {
      worker.recognize.mockResolvedValueOnce(response(raw, 90, blocks(words))).mockResolvedValueOnce(response(amount, confidence));
      expect(await recognizeReceipt(photo)).toEqual({ text: raw, confidence: 90 });
    }
  });

  it('retains the original when the optional numeric pass fails', async () => {
    worker.recognize.mockResolvedValueOnce(response(raw, 90, blocks(words))).mockRejectedValueOnce(new Error('OCR failed'));
    expect(await recognizeReceipt(photo)).toEqual({ text: raw, confidence: 90 });
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('cancels the optional numeric read and releases the worker', async () => {
    const controller = new AbortController();
    let started;
    const ready = new Promise(resolve => { started = resolve; });
    worker.recognize.mockResolvedValueOnce(response(raw, 90, blocks(words))).mockImplementationOnce(() => {
      started();
      return new Promise(() => {});
    });
    const request = recognizeReceipt(photo, { signal: controller.signal });
    expect(await Promise.race([ready.then(() => true), request.then(() => false)])).toBe(true);
    controller.abort();
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('provides a suggestion without changing the parsed total or merchandise', () => {
    const result = parseReceiptOcr({ text: raw, numericTotalText: corrected });
    expect(result).toMatchObject({ totalCents: null, numericTotalSuggestionCents: 249, rawText: raw, reconciled: false });
    expect(result.items.map(item => item.amountCents)).toEqual([249]);
  });

  it('rejects a numeric candidate with changed products or an existing valid total', () => {
    expect(parseReceiptOcr({ text: raw, numericTotalText: corrected.replace('BROT 2,49', 'BROT 2,59') }).numericTotalSuggestionCents).toBe(undefined);
    expect(parseReceiptOcr({ text: corrected, numericTotalText: corrected.replace('SUMME EUR 2,49', 'SUMME EUR 2,59') }).numericTotalSuggestionCents).toBe(undefined);
  });
});
