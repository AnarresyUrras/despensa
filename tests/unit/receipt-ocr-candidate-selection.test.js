import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorker } from 'tesseract.js';
import { recognizeReceipt as recognizeReceiptWithStrategy } from '../../src/services/receipts/ocrService.js';

const recognizeReceipt = (photo, options = {}) => recognizeReceiptWithStrategy(photo, { strategy: 'advanced', ...options });

vi.mock('tesseract.js', () => ({ createWorker: vi.fn() }));
const photo = new File(['fictional'], 'receipt.jpg', { type: 'image/jpeg' });
const enhanced = new Blob(['fictional'], { type: 'image/png' });
const complete = 'LIDL\n12.10.2026\nBROT 1,49 A\nMILCH 2,00 A\nZu zahlen 3,49';
const partial = 'LIDL\n12.10.2026\nBROT 1,49 A\nZu zahlen 3,49';
const response = (text, confidence) => ({ data: { text, confidence } });
let worker;
let preprocess;

beforeEach(() => {
  createWorker.mockReset();
  worker = {
    setParameters: vi.fn(async () => {}),
    recognize: vi.fn().mockResolvedValue(response(complete, 80)),
    terminate: vi.fn(async () => {})
  };
  createWorker.mockResolvedValue(worker);
  preprocess = vi.fn(async () => enhanced);
});

async function recognize(...results) {
  for (const result of results) worker.recognize.mockResolvedValueOnce(result);
  return recognizeReceipt(photo, { preprocess });
}

describe('receipt-aware OCR candidate selection', () => {
  it('prefers a reconciled receipt with additional merchandise even at lower confidence', async () => {
    expect(await recognize(response(partial, 82), response(complete, 76))).toEqual({ text: complete, confidence: 76 });
    expect(worker.recognize).toHaveBeenCalledTimes(2);
  });

  it('retries a high-confidence receipt with a known but unreconciled total', async () => {
    expect(await recognize(response(partial, 96), response(complete, 80))).toEqual({ text: complete, confidence: 80 });
    expect(worker.recognize).toHaveBeenCalledTimes(2);
  });

  it('keeps a complete high-confidence receipt without an extra pass', async () => {
    expect(await recognize(response(complete, 96))).toEqual({ text: complete, confidence: 96 });
    expect(worker.recognize).toHaveBeenCalledOnce();
  });

  it('does not replace a reconciled receipt with a high-confidence fragment', async () => {
    const fragment = partial + '\n' + 'Long unrelated footer text '.repeat(5);
    expect(await recognize(response(complete, 65), response(fragment, 99))).toEqual({ text: complete, confidence: 65 });
  });

  it('does not replace a known total with a contradictory total even if arithmetic agrees', async () => {
    const conflict = complete.replace('MILCH 2,00', 'MILCH 3,00').replace('3,49', '4,49');
    expect(await recognize(response(complete, 65), response(conflict, 99))).toEqual({ text: complete, confidence: 65 });
  });

  it('does not trade known retailer or date for a different one', async () => {
    for (const conflict of [complete.replace('LIDL', 'REWE'), complete.replace('12.10.2026', '13.10.2026')]) {
      expect(await recognize(response(complete, 65), response(conflict, 99))).toEqual({ text: complete, confidence: 65 });
    }
  });

  it('accepts a recovered date without requiring a higher OCR confidence', async () => {
    const undated = complete.replace('12.10.2026\n', '');
    expect(await recognize(response(undated, 80), response(complete, 76))).toEqual({ text: complete, confidence: 76 });
  });

  it('does not replace an existing product with a different price even at the same reconciled total', async () => {
    const conflict = complete.replace('BROT 1,49', 'BROT 1,59').replace('MILCH 2,00', 'MILCH 1,90');
    expect(await recognize(response(complete, 65), response(conflict, 99))).toEqual({ text: complete, confidence: 65 });
  });

  it('preserves repeated products as distinct entries', async () => {
    const original = 'LIDL\n12.10.2026\nBROT 1,00 A\nBROT 1,00 A\nZu zahlen 2,00';
    const conflict = original.replace('BROT 1,00 A\nBROT 1,00 A', 'BROT 1,00 A\nMILCH 1,00 A');
    expect(await recognize(response(original, 65), response(conflict, 99))).toEqual({ text: original, confidence: 65 });
  });

  it('bounds inconsistent high-confidence results to three full reads', async () => {
    worker.recognize.mockResolvedValue(response(partial, 95));
    expect(await recognizeReceipt(photo, { preprocess })).toEqual({ text: partial, confidence: 95 });
    expect(worker.recognize).toHaveBeenCalledTimes(3);
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('does not prefer additional unverified merchandise solely for higher confidence', async () => {
    const noisy = partial.replace('Zu zahlen', 'KEKS 0,50 A\nZu zahlen');
    worker.recognize.mockResolvedValue(response(noisy, 99));
    expect(await recognize(response(partial, 65), response(noisy, 99))).toEqual({ text: partial, confidence: 65 });
    expect(worker.recognize).toHaveBeenCalledTimes(3);
  });

  it('does not add offsetting product and discount lines to an already balanced receipt', async () => {
    const noisy = complete.replace('Zu zahlen', 'KEKS 0,50 A\nRABATT -0,50\nZu zahlen');
    expect(await recognize(response(complete, 65), response(noisy, 99))).toEqual({ text: complete, confidence: 65 });
  });

  it('does not treat a conflicting tax-derived total as a confirmed total', async () => {
    const original = 'LIDL\nBROT 1,00 A\nZu zahlen 1,00';
    const conflict = original + '\nMWST% MWST + Netto = Brutto\nA 7 % 0,14 2,00 2,14';
    expect(await recognize(response(original, 65), response(conflict, 99))).toEqual({ text: original, confidence: 65 });
  });
});
