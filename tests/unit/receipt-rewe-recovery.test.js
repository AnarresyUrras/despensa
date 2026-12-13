import { describe, expect, it } from 'vitest';
import { parseReceipt } from '../../src/domain/receipts/receiptParser.js';
import { parseReceiptOcr, shouldPreferReceiptOcr } from '../../src/domain/receipts/receiptOcrSelection.js';

// Fictional amounts and identifiers. Only the OCR error patterns are retained.
const damaged = [
  'LER MÜLE', 'Musterstraße I6 /', 'DBROT KORN „9 a u"',
  'BUTTER CROTSSAN s ;p AM', '.. EUR 6,42 4', '5 A Da SUMM! ( ;',
  '- au | -UR Ka', 'Geg. VISA E 6, 42', '1 nn N Ya4+ Mat Br to',
  'E TSE-Transaktion: 12345 €:', '12.10.20 ,.84. Bon-Nr. :12',
  'Zeine REWE Bonus-Vorteile heute s', 'REWE Bonus-Guthaben 0,10 EUR',
  'Aktuelles Bonus-Guthaben 1,47 EUR'
].join('\n');

describe('REWE corrupted OCR recovery', () => {
  it('recognizes the retailer from receipt-specific secondary evidence', () => {
    expect(parseReceipt(damaged).retailer).toBe('REWE');
  });
  it('keeps damaged dates and merchandise unknown and proposes the corroborated total', () => {
    expect(parseReceipt(damaged)).toMatchObject({ retailer: 'REWE', date: null, items: [],
      totalCents: null, paymentTotalSuggestionCents: 642, reconciled: false });
  });
  it('does not trust a conflicting payment amount', () => {
    expect(parseReceipt(damaged.replace('6, 42', '6, 43')).paymentTotalSuggestionCents).toBe(undefined);
  });
  it('does not trust a single amount or a missing total marker', () => {
    expect(parseReceipt(damaged.replace('5 A Da SUMM! ( ;', 'unclear')).paymentTotalSuggestionCents).toBe(undefined);
    expect(parseReceipt(damaged.replace('Geg. VISA E 6, 42', 'unclear')).paymentTotalSuggestionCents).toBe(undefined);
  });
  it('does not recover ambiguous repeated totals or payments', () => {
    expect(parseReceipt(damaged.replace('.. EUR 6,42 4', '.. EUR 6,42 4\n.. EUR 6,43 4')).paymentTotalSuggestionCents).toBe(undefined);
    expect(parseReceipt(damaged.replace('Geg. VISA E 6, 42', 'Geg. VISA E 6, 42\nGeg. VISA E 6, 42')).paymentTotalSuggestionCents).toBe(undefined);
  });
  it('does not identify a store using the loyalty phrase alone', () => {
    expect(parseReceipt('MUSTER MARKT\nZeine REWE Bonus-Vorteile heute s').retailer).toBe(null);
  });
  it('does not override a recognized different retailer', () => {
    expect(parseReceipt('ALDI NORD\n' + damaged).retailer).toBe('ALDI NORD');
  });
  it('protects the payment suggestion when comparing OCR candidates', () => {
    const original = { result: { text: damaged, confidence: 55 }, receipt: parseReceipt(damaged) };
    const text = 'REWE\nBROT 6,43\nSUMME EUR 6,43';
    const alternative = { result: { text, confidence: 99 }, receipt: parseReceipt(text) };
    expect(shouldPreferReceiptOcr(original, alternative)).toBe(false);
  });
  it('does not offer an independent numeric suggestion that conflicts with payment evidence', () => {
    const receipt = parseReceiptOcr({ text: damaged, numericTotalText: 'REWE\nSUMME EUR 6,43' });
    expect(receipt.paymentTotalSuggestionCents).toBe(642);
    expect(receipt.numericTotalSuggestionCents).toBe(undefined);
  });
  it('does not change clean REWE receipts', () => {
    expect(parseReceipt('REWE\n12.10.2026\nBROT 6,42 B\nSUMME EUR 6,42\nGeg. VISA EUR 6,42')).toMatchObject({
      totalCents: 642, reconciled: true, retailer: 'REWE' });
  });
});
