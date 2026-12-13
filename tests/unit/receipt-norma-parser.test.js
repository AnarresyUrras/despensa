import { describe, expect, it } from 'vitest';
import { parseReceipt } from '../../src/domain/receipts/receiptParser.js';

// Fictional fixtures reproduce layout and OCR error patterns, not household data.
const receipt = (...lines) => lines.join('\n');

describe('RECEIPT-02: NORMA receipt regression', () => {
  it('recognizes NORMA and its multiline quantity and amount layout', () => {
    const result = parseReceipt(receipt(
      'NORMA', 'www.norma-online.de', '10.12.2026',
      'Äpfel 2,19 € A', 'Brötchen', '3 x 0,59 € 1,77 € A',
      'Joghurt 1,09 € A', 'Einkaufswert 5,05 €', 'Summe 5,05 €',
      'Artikel 5', 'Gegeben', 'MasterCard 5,05 €',
      'MwSt Übersicht', 'A 7,00 % 4,72 € 0,33 €'
    ));
    expect(result).toMatchObject({
      retailer: 'NORMA', date: '2026-12-10', totalCents: 505,
      subtotalCents: 505, differenceCents: 0, reconciled: true
    });
    expect(result.items.map(item => [item.description, item.amountCents])).toEqual([
      ['Äpfel', 219], ['Brötchen', 177], ['Joghurt', 109]
    ]);
    expect(result.items[1]).toMatchObject({ quantity: 3, unitPriceCents: 59 });
    expect(result.items[0].quantity).toBeNull();
  });

  it('uses the retailer domain even when the logo is unreadable', () => {
    const result = parseReceipt(receipt('PA', 'WWW. Norma an) 1ne, de', 'Reis 1,79 € A', 'Summe 1,79 €'));
    expect(result).toMatchObject({ retailer: 'NORMA', date: null, totalCents: 179, reconciled: true });
  });

  it('excludes tax and payment rows even when the receipt total is corrupted', () => {
    const result = parseReceipt(receipt(
      'NORMA', 'Reis 1,79 € A', 'Einkaufswert 1,70 €', ',UmMe 1,97 €',
      'Gegeben', 'MasterCard 1,793 €', 'ir -MwST Übersicht',
      'A 7,00 % 1,67 € 0,12 €'
    ));
    expect(result).toMatchObject({ retailer: 'NORMA', date: null, totalCents: null, reconciled: false });
    expect(result.items.map(item => item.description)).toEqual(['Reis']);
  });

  it('does not silently infer a valid amount from a malformed OCR token', () => {
    const result = parseReceipt(receipt('NORMA', 'Reis 1,799 © A', 'Summe 1,79 €'));
    expect(result).toMatchObject({ totalCents: 179, reconciled: false });
    expect(result.items).toEqual([]);
    expect(result.unparsedLines).toContain('Reis 1,799 © A');
  });

  it('preserves contradictory multiline merchandise for explicit review', () => {
    const result = parseReceipt(receipt('NORMA', 'Brötchen', '3 x 0,59 € 1,97 € A', 'Summe 1,97 €'));
    expect(result.reconciled).toBe(false);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ quantity: 3, amountCents: 197, unitPriceCents: null,
      quantityConflict: { quantity: 3, unitPriceCents: 59, amountCents: 197 } });
  });

  it('does not identify NORMA from an unrelated product description', () => {
    const result = parseReceipt(receipt('MUSTER MARKT', 'Norma Backform 4,99 €', 'Summe 4,99 €'));
    expect(result).toMatchObject({ retailer: null, totalCents: 499, reconciled: true });
    expect(result.items).toHaveLength(1);
  });

  it('accepts damaged currency symbols without changing recognized digits or raw text', () => {
    const text = receipt('NORMA', 'Brötchen', '3x 0,59 € 1,77 © A',
      'Chips 0,99 &E A', 'Summe 2,76 €');
    const result = parseReceipt(text);
    expect(result).toMatchObject({ rawText: text, totalCents: 276, reconciled: true });
    expect(result.items.map(item => [item.description, item.amountCents])).toEqual([
      ['Brötchen', 177], ['Chips', 99]
    ]);
    expect(result.items[0].rawLine).toBe('Brötchen\n3x 0,59 € 1,77 © A');
  });

  it('never promotes a subtotal to a final total or uses a tax row as merchandise', () => {
    const result = parseReceipt(receipt('NORMA', 'Reis 1,79 € A',
      'Einkaufswert 1,79 €', 'A 7,00 % 1,67 € 0,12 €'));
    expect(result).toMatchObject({ totalCents: null, reconciled: false });
    expect(result.items.map(item => item.description)).toEqual(['Reis']);
  });

});
