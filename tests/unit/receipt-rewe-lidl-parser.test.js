import { describe, expect, it } from 'vitest';
import { parseReceipt } from '../../src/domain/receipts/receiptParser.js';

// Fictional fixtures reproduce observed layouts without household data.
const receipt = (...lines) => lines.join('\n');

describe('RECEIPT-02: REWE and Lidl adapters', () => {
  it('recognizes REWE currency-before-total and a separate weighted detail', () => {
    const result = parseReceipt(receipt('REWE', 'REWE MUSTER OHG', 'EUR',
      'ÄPFEL 1,08 B', '0,540 kg x 2,00 EUR/kg', 'BROT 2,13 B',
      'SUMME EUR 3,21', 'Geg. VISA EUR 3,21', 'Steuer % Netto Steuer Brutto',
      'B= 7,0% 3,00 0,21 3,21', '15.10.2026 18:44',
      'Deine REWE Bonus-Vorteile heute', 'Bonus-Guthaben 0,10 EUR'));
    expect(result).toMatchObject({ retailer: 'REWE', date: '2026-10-15',
      totalCents: 321, subtotalCents: 321, reconciled: true });
    expect(result.items.map(item => [item.description, item.amountCents])).toEqual([['ÄPFEL', 108], ['BROT', 213]]);
    expect(result.items[0]).toMatchObject({ quantity: 0.54, unit: 'kg', unitPriceCents: 200 });
  });

  it('excludes REWE payment, tax and bonus rows when the final total is malformed', () => {
    const result = parseReceipt(receipt('REWE', 'BROT 2,13 B', 'SUMME EUR 2,1X',
      'Geg. VISA EUR 2,13', 'Steuer % Netto Steuer Brutto', 'B= 7,0% 1,99 0,14 2,13',
      'Bonus-Guthaben 0,10 EUR'));
    expect(result).toMatchObject({ totalCents: null, reconciled: false });
    expect(result.items.map(item => item.description)).toEqual(['BROT']);
  });

  it('recognizes Lidl inline unit price, quantity and extended price', () => {
    const result = parseReceipt(receipt('LIDL', 'EUR', 'BIRNEN 1,50 x 2 3,00 A',
      'KEKSE 1,00 x 3 3,00 A', 'BROT 1,49 A', 'Zu zahlen 7,49',
      'Kreditkarte 7,49', 'MWST% MWST + Netto = Brutto', 'A 7 % 0,49 7,00 7,49',
      'Summe 0,49 7,00 7,49', 'Betrag 7,49 EUR', '28.10.2026 17:55'));
    expect(result).toMatchObject({ retailer: 'LIDL', date: '2026-10-28',
      totalCents: 749, subtotalCents: 749, reconciled: true });
    expect(result.items.map(item => [item.description, item.quantity, item.unitPriceCents, item.amountCents])).toEqual([
      ['BIRNEN', 2, 150, 300], ['KEKSE', 3, 100, 300], ['BROT', null, null, 149]
    ]);
  });

  it('does not silently accept contradictory or malformed Lidl inline prices', () => {
    const result = parseReceipt(receipt('LIDL', 'BIRNEN 1,50 x 2 3,10 A',
      'KEKSE 1,009 x 3 3,00 A', 'BROT 1,49 A', 'Zu zahlen 7,59'));
    expect(result).toMatchObject({ reconciled: false });
    expect(result.items.map(item => item.description)).toEqual(['BROT']);
    expect(result.unparsedLines).toContain('BIRNEN 1,50 x 2 3,10 A');
    expect(result.unparsedLines).toContain('KEKSE 1,009 x 3 3,00 A');
  });

  it('keeps Lidl payment and VAT rows out of merchandise even with a missing total', () => {
    const result = parseReceipt(receipt('LIDL', 'BROT 1,49 A', 'Kreditkarte 1,49',
      'MWST% MWST + Netto = Brutto', 'A 7 % 0,10 1,39 1,49',
      'Summe 0,10 1,39 1,49', 'Betrag 1,49 EUR'));
    expect(result).toMatchObject({ totalCents: null, reconciled: false });
    expect(result.items.map(item => item.description)).toEqual(['BROT']);
  });

  it('preserves actual discounts and deposits before the Lidl footer', () => {
    const result = parseReceipt(receipt('LIDL', 'WASSER 1,00 x 2 2,00 A',
      'PFAND 0,50 B', 'RABATT -0,25 A', 'Zu zahlen 2,25', 'Kreditkarte 2,25'));
    expect(result).toMatchObject({ totalCents: 225, reconciled: true });
    expect(result.items.map(item => item.kind)).toEqual(['product', 'deposit', 'discount']);
  });

  it('does not allow a card slip to override a conflicting or absent REWE total', () => {
    const missing = parseReceipt(receipt('REWE', 'BROT 2,13 B', 'Geg. VISA EUR 2,13', 'Betrag 2,13 EUR'));
    expect(missing).toMatchObject({ totalCents: null, reconciled: false });
    const conflict = parseReceipt(receipt('REWE', 'BROT 2,13 B', 'SUMME EUR 2,13',
      'SUMME EUR 2,31', 'Geg. VISA EUR 2,13'));
    expect(conflict).toMatchObject({ totalCents: null, reconciled: false });
  });

  it('leaves generic receipts unchanged when a retailer adapter does not match', () => {
    const result = parseReceipt(receipt('MUSTER MARKT', 'BIRNEN 2,00', 'Summe 2,00'));
    expect(result).toMatchObject({ retailer: null, totalCents: 200, reconciled: true });
    expect(result.items[0].quantity).toBeNull();
  });

  it('suggests a total from an intact REWE VAT table without replacing the OCR total', () => {
    const result = parseReceipt(receipt('REWE', 'BROT 3,21 B', 'SUMME EUR 3,12',
      'Steuer % Netto Steuer Brutto', 'B= 7,0% 3,00 0,21 3,21'));
    expect(result).toMatchObject({ totalCents: 312, taxTotalSuggestionCents: 321, reconciled: false });
  });

  it('suggests a total from a Lidl VAT table without counting its summary twice', () => {
    const result = parseReceipt(receipt('LIDL', 'BROT 3,21 A', 'Zu zahlen 3,12',
      'MWST% MWST + Netto = Brutto', 'A 7 % 0,21 3,00 3,21',
      'B 19 % 0,19 1,00 1,19', 'Summe 0,40 4,00 4,40'));
    expect(result).toMatchObject({ totalCents: 312, taxTotalSuggestionCents: 440, reconciled: false });
  });

  it.each([
    ['REWE', 'Steuer % Netto Steuer Brutto', 'B= 7,0% 0,21 3,21'],
    ['LIDL', 'MWST% MWST + Netto = Brutto', 'A 7 % 0,21 3,00 3,21\nSumme 0,21 3,00 3,12'],
    ['LIDL', 'MWST% MWST + Netto = Brutto', 'A 7 % 0,21 3,00 3,21\nA 7 % 0,21 3,00 3,21'],
    ['REWE', 'Steuer % Netto Steuer Brutto', 'B= 7,0% 3,00 0,21 3,12']
  ])('does not suggest a total for incomplete or contradictory %s tax data', (retailer, heading, rows) => {
    const result = parseReceipt(receipt(retailer, 'BROT 3,21', 'Summe 3,12', heading, rows));
    expect(result.taxTotalSuggestionCents).toBe(undefined);
  });
});
