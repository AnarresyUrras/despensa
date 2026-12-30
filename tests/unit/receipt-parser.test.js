import { describe, expect, it } from 'vitest';
import { parseReceipt } from '../../src/domain/receipts/receiptParser.js';

// Fictional OCR text; no real household or payment data.
const receipt = (...lines) => lines.join('\n');

describe('universal German receipt parser', () => {
  it.each([
    ['REWE', 'MILCH 1,49 A', 'BROT 2,19 B', 'SUMME 3,68 EUR'],
    ['LIDL', 'MILCH 1,49', 'BROT 2,19', 'GESAMTSUMME 3,68'],
    ['ALDI NORD', 'MILCH  1,49 A', 'BROT  2,19 A', 'ZU ZAHLEN: 3,68'],
    ['EDEKA', 'MILCH 1,49 €', 'BROT 2,19 €', 'TOTAL 3,68 €'],
    ['KAUFLAND', 'MILCH 1,49 B', 'BROT 2,19 B', 'ENDSUMME 3,68']
  ])('uses the same rules for %s', (retailer, milk, bread, total) => {
    const result = parseReceipt(receipt(retailer, '12.12.2026 18:42', milk, bread, total));
    expect(result).toMatchObject({ retailer, date: '2026-12-12', totalCents: 368, subtotalCents: 368, differenceCents: 0, reconciled: true });
    expect(result.items.map(item => [item.description, item.amountCents])).toEqual([['MILCH', 149], ['BROT', 219]]);
    expect(result.items[0].quantity).toBeNull();
  });

  it('uses the same parser for unknown retailers without inventing their name or a date', () => {
    const result = parseReceipt(receipt('MUSTER MARKT', 'REIS 1,99', 'TOTAL 1,99'));
    expect(result).toMatchObject({ retailer: null, date: null, reconciled: true });
    expect(result.unparsedLines).toContain('MUSTER MARKT');
  });

  it('keeps repeated product lines and explicit quantities separate', () => {
    const result = parseReceipt(receipt('MILCH 1,49', '2 x MILCH 2,98', 'SUMME 4,47'));
    expect(result.items).toHaveLength(2);
    expect(result.items.map(item => item.quantity)).toEqual([null, 2]);
    expect(result.reconciled).toBe(true);
  });

  it('accepts a weighted quantity detail when its arithmetic matches the preceding item', () => {
    const result = parseReceipt(receipt('PAPRIKA 1,35', '0,450 kg x 2,99 EUR/kg', 'SUMME 1,35'));
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ quantity: 0.45, unit: 'kg', unitPriceCents: 299, amountCents: 135 });
    expect(result.reconciled).toBe(true);
  });

  it('does not attach a mismatched quantity detail to a product', () => {
    const result = parseReceipt(receipt('PAPRIKA 1,35', '0,450 kg x 9,99', 'SUMME 1,35'));
    expect(result.items[0].quantity).toBeNull();
    expect(result.unparsedLines).toContain('0,450 kg x 9,99');
  });

  it('classifies deposits, discounts and returns without adding payment or tax lines', () => {
    const result = parseReceipt(receipt('WASSER 3,00', 'PFAND 0,25', 'RABATT -0,50', 'LEERGUT 0,25-', 'RETOURE -1,00', 'ZWISCHENSUMME 1,50', 'SUMME 1,50', 'KARTENZAHLUNG 1,50', 'MWST 0,24'));
    expect(result.items.map(item => item.kind)).toEqual(['product', 'deposit', 'discount', 'deposit', 'return']);
    expect(result.items.map(item => item.amountCents)).toEqual([300, 25, -50, -25, -100]);
    expect(result.reconciled).toBe(true);
  });

  it('reports a discrepancy in integer cents and preserves malformed OCR text', () => {
    const result = parseReceipt(receipt('MILCH 1,49', 'BROT 2,1X', 'SUMME 3,68'));
    expect(result).toMatchObject({ totalCents: 368, subtotalCents: 149, differenceCents: 219, reconciled: false });
    expect(result.unparsedLines).toContain('BROT 2,1X');
  });

  it('does not guess missing or conflicting totals or impossible calendar dates', () => {
    for (const text of ['31.02.2026\nMILCH 1,49', 'MILCH 1,49\nSUMME 1,49\nTOTAL 2,00', 'MILCH 1,49\nSUMME 1,4X']) {
      expect(parseReceipt(text)).toMatchObject({ date: null, totalCents: null, differenceCents: null, reconciled: false });
    }
  });

  it('handles German thousands separators without rounding monetary values', () => {
    expect(parseReceipt('WARE 1.234,56\nSUMME 1.234,56')).toMatchObject({ totalCents: 123456, subtotalCents: 123456, reconciled: true });
  });

  it('does not mark an empty receipt as reconciled', () => {
    expect(parseReceipt('SUMME 0,00')).toMatchObject({ items: [], reconciled: false });
    expect(parseReceipt('')).toMatchObject({ items: [], totalCents: null, reconciled: false });
    expect(() => parseReceipt(null)).toThrow(TypeError);
  });
});

describe('explicit measured rate decimal punctuation', () => {
  it.each([
    ['0,375 kg x 4.00 EUR/kg', 150, 0.375, 'kg', 400],
    ['250 g x 6.00 EUR/kg', 150, 250, 'g', 600],
    ['0.750 l × 2.40 EUR/l', 180, 0.75, 'l', 240],
    ['125 ml x 8.00 €/l', 100, 125, 'ml', 800]
  ])('accepts an explicit compatible rate: %s', (detail, amount, quantity, unit, unitPriceCents) => {
    const cost = (amount / 100).toFixed(2).replace('.', ',');
    const result = parseReceipt(receipt('TESTWARE ' + cost, detail, 'SUMME ' + cost));
    expect(result.items[0]).toMatchObject({ quantity, unit, unitPriceCents, amountCents: amount });
    expect(result.reconciled).toBe(true);
  });

  it.each(['0,375 kg x 4.01 EUR/l', '0,375 kg x 8.00 EUR/kg',
    '0,375 kg x 4.00', 'OTHER ITEM 0,375 kg x 4.00 EUR/kg',
    '0,375 kg x 4.000 EUR/kg', '2 Stk x 0.75 EUR/Stk'])('leaves conflicting or ambiguous rates unassigned: %s', detail => {
    const result = parseReceipt(receipt('TESTWARE 1,50', detail, 'SUMME 1,50'));
    expect(result.items[0]).toMatchObject({ quantity: null, unitPriceCents: null });
    expect(result.unparsedLines).toContain(detail);
  });

  it('does not interpret dot-separated line prices or totals as monetary evidence', () => {
    expect(parseReceipt('TESTWARE 1.50\nSUMME 1.50')).toMatchObject({items: [], totalCents: null});
  });
});

it('accepts a tax suffix with missing whitespace only when a following explicit measured detail verifies it', () => {
  expect(parseReceipt('TEST PRODUCE 1,50B\n0,375 kg x 4.00 EUR/kg\nSUMME 1,50').items[0]).toMatchObject({
    description:'TEST PRODUCE',amountCents:150,quantity:0.375,unit:'kg',unitPriceCents:400
  });
  for (const following of ['', '0,375 kg x 4.00 EUR/l', '0,375 kg x 8.00 EUR/kg', '2 Stk x 0,75']) {
    expect(parseReceipt('TEST PRODUCE 1,50B\n'+following+'\nSUMME 1,50').items).toHaveLength(0);
  }
});
