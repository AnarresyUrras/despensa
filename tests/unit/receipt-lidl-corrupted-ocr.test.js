import { describe, expect, it } from 'vitest';
import { parseReceipt } from '../../src/domain/receipts/receiptParser.js';

// Fictional data reproducing OCR corruption patterns, not a real receipt.
const lines = (...values) => values.join('\n');
const damaged = ({ payment = '8,56', card = '8,56', summary = '0,56 8,00 8,56', header = 'Ba U A', footer = 'Lade dir die Lidl Plus App herunter', register = 'Seriennr. Kasse: LDL-000-1234-56' } = {}) => lines(
  header, 'Musterstraße', '12345 Musterstadt', 'BIRNEN hell ker | EUR',
  'KEKSE Os 1; Ed X 2 3,98 A', 'DONUT we. 8 WA', 'x ph 856 }',
  `reditkarte ${payment} » . Te`, 'MWSTX MWST ; TS', 'A 7% Br: a PA Da 7',
  `a. Sum ${summary} EA Tab`, footer, register,
  'K-U-N-D-E-N-B-E-L-E-G', 'Bezahlung. VISA', `| Betrag ${card} EUR`, '23.10.2026_ 17:55'
);

describe('Lidl corrupted OCR', () => {
  it('identifies Lidl from independent footer and register evidence', () => {
    expect(parseReceipt(damaged())).toMatchObject({ retailer: 'LIDL', date: '2026-10-23' });
  });
  it('suggests a corroborated gross without filling the final total', () => {
    expect(parseReceipt(damaged())).toMatchObject({ totalCents: null, taxTotalSuggestionCents: 856, reconciled: false });
  });
  it('does not interpret a damaged quantity line or payment as a product', () => {
    const result = parseReceipt(damaged());
    expect(result.items).toEqual([]);
    expect(result.unparsedLines).toContain('KEKSE Os 1; Ed X 2 3,98 A');
  });
  it('does not infer Lidl from a loyalty advertisement alone', () => {
    expect(parseReceipt(damaged({ register: 'Seriennr. Kasse: UNKNOWN' })).retailer).toBeNull();
  });
  it('does not override a recognized different retailer', () => {
    expect(parseReceipt(damaged({ header: 'ALDI NORD' })).retailer).toBe('ALDI NORD');
    expect(parseReceipt(damaged({ header: 'REWE' })).retailer).toBe('REWE');
  });
  it.each([
    ['different payment', { payment: '8,65' }],
    ['different card slip', { card: '8,65' }],
    ['invalid fiscal arithmetic', { summary: '0,56 8,00 8,65' }],
    ['missing payment', { payment: '8,5X' }],
    ['missing card amount', { card: '8,5X' }]
  ])('does not suggest a total with %s', (_name, options) => {
    expect(parseReceipt(damaged(options)).taxTotalSuggestionCents).toBe(undefined);
  });
  it('rejects a conflicting additional payment or fiscal summary', () => {
    for (const text of [
      damaged().replace('MWSTX', 'Kreditkarte 1,00\nMWSTX'),
      damaged().replace('EA Tab', 'EA Tab\na. Sum 0,49 7,00 7,49 EA Tab')
    ]) expect(parseReceipt(text).taxTotalSuggestionCents).toBe(undefined);
  });
  it('does not reinterpret a clean but inconsistent fiscal table', () => {
    const result = parseReceipt(lines('LIDL', 'BROT 8,56 A', 'Zu zahlen 8,56',
      'Kreditkarte 8,56', 'MWST% MWST + Netto = Brutto', 'A 7 % 0,56 8,00 8,65',
      'Summe 0,56 8,00 8,56', 'K-U-N-D-E-N-B-E-L-E-G', 'Bezahlung VISA', 'Betrag 8,56 EUR'));
    expect(result.taxTotalSuggestionCents).toBe(undefined);
  });
});
