import { describe, expect, it } from 'vitest';
import { parseReceipt } from '../../src/domain/receipts/receiptParser.js';
import { parseReceiptOcr } from '../../src/domain/receipts/receiptOcrSelection.js';

// Fictional amounts reproduce the purchase and separate card-slip layout.
const purchase = ['NORMA I', 'Brot 2,00 € A', 'Reis 5,00 € A'];
const card = ['Gegeben', 'MasterCard 7,00 €'];
const slip = ['-K-U-N-D-E-N-B-E-L-E-G-', 'Terminal-ID: 12345', 'Kartenzahlung', 'kontaktlos', 'Debit Mastercard', 'EUR 7,00'];
const vat = ['---MwSt Übersicht---', 'A 7,00 % 6,54 € 0,46 €'];
const parse = (...lines) => parseReceipt(lines.flat().join('\n'));

describe('NORMA corroborated card payment', () => {
  it('suggests the repeated payment if the printed total was misread', () => {
    expect(parse(purchase, 'Summe 7,90 €', card, slip)).toMatchObject({
      totalCents: 790, paymentTotalSuggestionCents: 700, subtotalCents: 700, reconciled: false
    });
  });
  it('suggests the payment when the subtotal and total contradict each other', () => {
    expect(parse(purchase, 'Einkaufswert 7,00 €', 'Summe 7,90 €', card, slip)).toMatchObject({
      totalCents: null, paymentTotalSuggestionCents: 700, reconciled: false
    });
  });
  it('suggests the payment when the printed total is missing', () => {
    expect(parse(purchase, card, slip)).toMatchObject({ totalCents: null, paymentTotalSuggestionCents: 700 });
  });
  it('retains the VAT suggestion when both sources agree', () => {
    const result = parse(purchase, 'Summe 7,90 €', card, vat, slip);
    expect(result.taxTotalSuggestionCents).toBe(700);
    expect(result.paymentTotalSuggestionCents).toBe(undefined);
  });
  it('requires manual entry when the VAT and repeated card evidence conflict', () => {
    const result = parse(purchase, 'Summe 7,00 €', card, ['MwSt Übersicht', 'A 7,00 % 5,00 € 0,35 €'], slip);
    expect(result).toMatchObject({ totalCents: null, totalEvidenceConflict: true, reconciled: false });
    expect(result.taxTotalSuggestionCents).toBe(undefined);
    expect(result.paymentTotalSuggestionCents).toBe(undefined);
  });
  it('does not turn a single payment line into a suggested total', () => {
    expect(parse(purchase, card).paymentTotalSuggestionCents).toBe(undefined);
  });
  it('rejects mismatching card amounts', () => {
    expect(parse(purchase, card, [...slip.slice(0, -1), 'EUR 7,01']).paymentTotalSuggestionCents).toBe(undefined);
  });
  it('rejects a mixed cash and card payment', () => {
    expect(parse(purchase, ['Gegeben', 'Bar 1,00 €', 'MasterCard 7,00 €'], slip).paymentTotalSuggestionCents).toBe(undefined);
  });
  it('rejects ambiguous repeated card rows', () => {
    expect(parse(purchase, card, 'MasterCard 7,00 €', slip).paymentTotalSuggestionCents).toBe(undefined);
  });
  it('does not treat a detached currency amount as a card slip', () => {
    expect(parse(purchase, card, 'EUR 7,00').paymentTotalSuggestionCents).toBe(undefined);
  });
  it('does not suggest an amount if the original total already agrees', () => {
    const result = parse(purchase, 'Summe 7,00 €', card, vat, slip);
    expect(result.paymentTotalSuggestionCents).toBe(undefined);
    expect(result.reconciled).toBe(true);
  });
  it('does not bypass conflicting evidence with numeric OCR', () => {
    const text = [...purchase, ...card, 'MwSt Übersicht', 'A 7,00 % 5,00 € 0,35 €', ...slip].join('\n');
    const result = parseReceiptOcr({ text, numericTotalText: [...purchase, 'Summe 7,00 €'].join('\n') });
    expect(result).toMatchObject({ totalCents: null, totalEvidenceConflict: true });
    expect(result.numericTotalSuggestionCents).toBe(undefined);
  });
});
