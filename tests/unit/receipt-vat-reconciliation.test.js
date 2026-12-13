import { describe, expect, it } from 'vitest';
import { parseReceipt } from '../../src/domain/receipts/receiptParser.js';

// Fictional amounts reproduce observed OCR errors without real receipt data.
const receipt = (...lines) => lines.join('\n');
const header = '---MwSt Übersicht---';
const columns = 'MwSt Wert Nettobetrag MwSt Anteil';
const row = 'A 7,00 % 6,54 € 0,46 €';

describe('RECEIPT-02: NORMA VAT total suggestions', () => {
  it('suggests a VAT-derived total when OCR totals conflict, without accepting it', () => {
    const result = parseReceipt(receipt('NORMA', 'Reis 2,00 € A',
      'Einkaufswert 7,10 €', ',UmMe 7,90 €', header, columns, row));
    expect(result).toMatchObject({ totalCents: null, taxTotalSuggestionCents: 700,
      date: null, subtotalCents: 200, reconciled: false });
    expect(result.items.map(item => item.description)).toEqual(['Reis']);
  });

  it('suggests a total from multiple distinct tax rates when the total is missing', () => {
    const result = parseReceipt(receipt('NORMA', 'Reis 3,21 € A', header, columns,
      'A 7,00 % 3,00 € 0,21 €', 'B 19,00 % 4,00 € 0,76 €', '-------'));
    expect(result).toMatchObject({ totalCents: null, taxTotalSuggestionCents: 797, reconciled: false });
  });

  it('does not silently replace a recognized but conflicting total', () => {
    const result = parseReceipt(receipt('NORMA', 'Reis 7,90 € A', 'Summe 7,90 €', header, row));
    expect(result).toMatchObject({ totalCents: 790, taxTotalSuggestionCents: 700, reconciled: false });
  });

  it('tolerates corrupted column headings before intact tax rows', () => {
    const result = parseReceipt(receipt('NORMA', 'Reis 2,00 € A', 'Summe 7,90 €',
      'ir -MwST Übersicht', 'MW.I1 4 ca dt m', 'X Met tobet MwSt Anteil', row, 'K () | |'));
    expect(result.taxTotalSuggestionCents).toBe(700);
  });

  it('does not suggest an alternative if the recognized total agrees', () => {
    const result = parseReceipt(receipt('NORMA', 'Reis 7,00 € A', 'Summe 7,00 €', header, row));
    expect(result.taxTotalSuggestionCents).toBe(undefined);
    expect(result.reconciled).toBe(true);
  });

  it.each([
    [row, 'B 19,00 % 4,00 € 0,7X €'],
    [row, row],
    [row, 'B 7,00 % 3,00 € 0,21 €'],
    ['A 7,00 % 6,54 € 0,99 €'],
    ['A 17,00 % 6,54 € 1,11 €'],
    ['A 7,00 % 6,549 € 0,46 €'],
    ['A 7,00 % 9999999999999999,00 € 0,46 €']
  ])('does not suggest a total from invalid or ambiguous VAT rows: %s', (...rows) => {
    const result = parseReceipt(receipt('NORMA', 'Reis 2,00 € A', header, ...rows));
    expect(result.taxTotalSuggestionCents).toBe(undefined);
  });

  it('requires an actual VAT section and does not change generic retailer behavior', () => {
    expect(parseReceipt(receipt('NORMA', 'Reis 2,00 € A', row)).taxTotalSuggestionCents).toBe(undefined);
    expect(parseReceipt(receipt('REWE', 'Reis 2,00 € A', 'Summe 2,00 €', header, row)).taxTotalSuggestionCents).toBe(undefined);
  });
});
