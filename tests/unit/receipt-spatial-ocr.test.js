import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorker } from 'tesseract.js';
import { recognizeReceipt as recognizeReceiptWithStrategy } from '../../src/services/receipts/ocrService.js';
import { reconstructReceiptText } from '../../src/services/receipts/spatialOcr.js';
import { parseReceiptOcr } from '../../src/domain/receipts/receiptOcrSelection.js';

const recognizeReceipt = (photo, options = {}) => recognizeReceiptWithStrategy(photo, { strategy: 'advanced', ...options });

vi.mock('tesseract.js', () => ({ createWorker: vi.fn() }));

const raw = 'LIDL\nBROT\nMILCH\n1,49 A\n2,00 A\nZu zahlen 3,49';
const restored = 'LIDL\nBROT 1,49 A\nMILCH 2,00 A\nZu zahlen 3,49';
const word = (text, x, y, width = 20, height = 12) => ({
  text, confidence: 90, bbox: { x0: x, y0: y, x1: x + width, y1: y + height }
});
const blocks = (...words) => words.map(entry => ({ paragraphs: [{ lines: [{ words: [entry] }] }] }));
const words = () => [word('LIDL', 10, 0), word('BROT', 10, 20), word('MILCH', 10, 40),
  word('1,49', 130, 21), word('A', 160, 21, 8), word('2,00', 130, 40), word('A', 160, 40, 8),
  word('Zu', 10, 65), word('zahlen', 35, 65, 40), word('3,49', 130, 65)];
const photo = new File(['fictional'], 'receipt.jpg', { type: 'image/jpeg' });
let worker;

beforeEach(() => {
  createWorker.mockReset();
  worker = { setParameters: vi.fn(async () => {}), recognize: vi.fn(async () => ({
    data: { text: raw, confidence: 90, blocks: blocks(...words()) }
  })), terminate: vi.fn(async () => {}) };
  createWorker.mockResolvedValue(worker);
});

describe('receipt spatial OCR', () => {
  it('joins independent columns using coordinates rather than OCR block order', () => {
    expect(reconstructReceiptText(raw, blocks(...words().reverse()))).toBe(restored);
  });

  it('does not merge nearby vertically distinct lines or repeated prices', () => {
    const text = 'BROT\nMILCH\n1,49\n1,49';
    expect(reconstructReceiptText(text, blocks(word('BROT', 0, 0), word('MILCH', 0, 14),
      word('1,49', 100, 1), word('1,49', 100, 15)))).toBe('BROT 1,49\nMILCH 1,49');
  });

  it('rejects missing words, extra words or invalid coordinates', () => {
    expect(reconstructReceiptText(raw, blocks(...words().slice(1)))).toBe(null);
    expect(reconstructReceiptText(raw, blocks(...words(), word('EXTRA', 0, 90)))).toBe(null);
    const invalid = words();
    invalid[0].bbox.x1 = NaN;
    expect(reconstructReceiptText(raw, blocks(...invalid))).toBe(null);
    expect(reconstructReceiptText(raw, null)).toBe(null);
    expect(reconstructReceiptText(raw, [{ paragraphs: {} }])).toBe(null);
  });

  it('rejects overlapping words rather than guessing their order', () => {
    expect(reconstructReceiptText('BROT 1,49', blocks(word('BROT', 0, 0), word('1,49', 5, 0)))).toBe(null);
  });

  it('does not return an unchanged candidate', () => {
    expect(reconstructReceiptText(restored, blocks(...words()))).toBe(null);
  });

  it('requests structured output and retains original OCR text without another pass', async () => {
    expect(await recognizeReceipt(photo)).toEqual({ text: raw, confidence: 90, spatialText: restored });
    expect(worker.recognize).toHaveBeenCalledExactlyOnceWith(photo, {}, { text: true, blocks: true });
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('returns the original result when structured output is unavailable', async () => {
    worker.recognize.mockResolvedValue({ data: { text: raw, confidence: 90, blocks: null } });
    expect(await recognizeReceipt(photo, { preprocess: async () => null })).toEqual({ text: raw, confidence: 90 });
    expect(worker.recognize).toHaveBeenCalledTimes(3);
  });

  it('does not mix coordinates from different OCR passes', async () => {
    worker.recognize.mockResolvedValueOnce({ data: { text: raw, confidence: 60, blocks: blocks(...words()) } });
    worker.recognize.mockResolvedValueOnce({ data: { text: restored, confidence: 95, blocks: null } });
    expect(await recognizeReceipt(photo, { preprocess: async () => null })).toEqual({ text: restored, confidence: 95 });
  });

  it('selects a reconciled spatial candidate only when the original total is preserved', () => {
    const result = parseReceiptOcr({ text: raw, spatialText: restored });
    expect(result).toMatchObject({ rawText: raw, spatialText: restored, totalCents: 349, reconciled: true });
    expect(result.items.map(item => [item.description, item.amountCents])).toEqual([['BROT', 149], ['MILCH', 200]]);
  });

  it('keeps already reconciled results and rejects a different or unknown original total', () => {
    expect(parseReceiptOcr({ text: restored, spatialText: raw }).rawText).toBe(restored);
    expect(parseReceiptOcr({ text: raw.replace('3,49', '3,50'), spatialText: restored }).reconciled).toBe(false);
    expect(parseReceiptOcr({ text: raw.replace('Zu zahlen 3,49', ''), spatialText: restored }).totalCents).toBe(null);
  });

  it('does not replace a previously recognized item even if the candidate reconciles', () => {
    const text = 'LIDL\nBROT 2,00\nMILCH\nZu zahlen 3,49';
    const result = parseReceiptOcr({ text, spatialText: restored });
    expect(result.items[0].amountCents).toBe(200);
    expect(result.reconciled).toBe(false);
  });

  it('preserves known retailer and date', () => {
    const dated = raw + '\n10.10.2026';
    expect(parseReceiptOcr({ text: dated, spatialText: restored }).date).toBe('2026-10-10');
    expect(parseReceiptOcr({ text: raw.replace('LIDL', 'REWE'), spatialText: restored }).retailer).toBe('REWE');
  });
});
