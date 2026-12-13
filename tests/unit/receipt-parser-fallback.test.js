import { describe, expect, it } from 'vitest';
import { parseReceipt } from '../../src/domain/receipts/receiptParser.js';

// Fictional amounts and dates reproduce the reported layout, not a private receipt.
const parse = (...lines) => parseReceipt(lines.join('\n'));

describe('receipt fallback and NORMA layout regression', () => {
  it('recognizes a header logo with one trailing OCR stroke', () => {
    expect(parse('NORMA I', 'Reis 1,79 € A', 'Summe 1,79 €').retailer).toBe('NORMA');
  });

  it('recognizes a narrowly damaged NORMA domain in the header', () => {
    expect(parse('MARKT', 'WWW. nor ma-onl ne, de ar', 'Reis 1,79 € A', 'Summe 1,79 €').retailer).toBe('NORMA');
  });

  it('does not interpret a NORMA product name as a retailer logo', () => {
    expect(parse('Norma Backform 4,99 €', 'Summe 4,99 €').retailer).toBe(null);
  });

  it('joins a generic multiline item and excludes the printed subtotal', () => {
    const result = parse('MUSTER MARKT', 'Reis 1,79 € A', 'Brötchen', '3 x 0,59 € 1,77 € A',
      'Einkaufswert 3,56 €', 'Summe 3,56 €');
    expect(result).toMatchObject({ retailer: null, totalCents: 356, subtotalCents: 356, reconciled: true });
    expect(result.items.map(item => [item.description, item.quantity, item.unitPriceCents, item.amountCents])).toEqual([
      ['Reis', null, null, 179], ['Brötchen', 3, 59, 177]
    ]);
  });

  it('does not invent a product for an orphan quantity line', () => {
    const result = parse('3 x 0,59 € 1,77 € A', 'Summe 1,77 €');
    expect(result.items).toEqual([]);
    expect(result.reconciled).toBe(false);
  });

  it('keeps a contradictory quantity line for explicit review', () => {
    const result = parse('Brötchen', '3 x 0,59 € 1,97 € A', 'Summe 1,97 €');
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ quantity: 3, amountCents: 197, unitPriceCents: null });
    expect(result.reconciled).toBe(false);
  });

  it('does not attach a quantity line to a website or subtotal', () => {
    for (const header of ['www.example.invalid', 'Einkaufswert']) {
      const result = parse(header, '3 x 0,59 € 1,77 € A', 'Summe 1,77 €');
      expect(result.items).toEqual([]);
    }
  });

  it('does not use a generic subtotal as a final total', () => {
    const result = parse('Reis 1,79 €', 'Einkaufswert 1,79 €');
    expect(result.items).toHaveLength(1);
    expect(result.totalCents).toBe(null);
  });

  it('excludes an ambiguous subtotal prefix but keeps an interior product word', () => {
    const result = parse('Einkaufswert Gutscheinbox 1,79 €', 'Summe 1,79 €');
    // The label at the start is ambiguous: prefer review over a false product.
    expect(result.reconciled).toBe(false);
    expect(parse('Buch Einkaufswert 1,79 €', 'Summe 1,79 €').items).toHaveLength(1);
  });

  it('recognizes an explicitly labeled short transaction date', () => {
    expect(parse('Reis 1,79 €', 'Summe 1,79 €', 'Datum 09.11.26 15:18 Uhr').date).toBe('2026-11-09');
  });

  it('rejects invalid and ambiguous short dates', () => {
    expect(parse('Datum 31.02.26 15:18 Uhr').date).toBe(null);
    expect(parse('MHD 09.11.26').date).toBe(null);
    expect(parse('09.11.26').date).toBe(null);
  });

  it('preserves a full four-digit year', () => {
    expect(parse('Datum 09.11.2025 15:18 Uhr').date).toBe('2025-11-09');
  });
});


describe('receipt reconciliation with rejected quantity lines', () => {
  it.each([
    ['NORMA', 'Milch 1,49 € A', 'Brötchen', '3 x 0,59 € 1,97 € A', 'Summe 1,49 €'],
    ['MUSTER MARKT', 'Milch 1,49 €', '3 x 0,59 € 1,77 € A', 'Summe 1,49 €'],
    ['REWE', 'ÄPFEL 1,08 B', '0,540 kg x 3,00 EUR/kg', 'Summe 1,08 €'],
    ['NORMA', 'Milch 1,49 € A', 'Brötchen', '3 x 0,599 € 1,77 € A', 'Summe 1,49 €']
  ].map(lines => [lines]))('does not reconcile an incomplete draft: %j', lines => {
    const result = parse(...lines);
    expect(result.differenceCents).toBe(lines.at(-2) === '3 x 0,59 € 1,97 € A' ? -197 : 0);
    expect(result.reconciled).toBe(false);
    if (lines.at(-2) === '3 x 0,59 € 1,97 € A') {
      expect(result.items).toHaveLength(2);
      expect(result.items[1].quantityConflict).toBeTruthy();
    } else expect(result.unparsedLines).toContain(lines.at(-2));
  });

  it('still reconciles a valid quantity breakdown', () => {
    expect(parse('NORMA', 'Milch 1,49 € A', 'Brötchen', '3 x 0,59 € 1,77 € A', 'Summe 3,26 €'))
      .toMatchObject({ differenceCents: 0, reconciled: true });
  });
});
