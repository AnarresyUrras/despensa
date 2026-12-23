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

it('reads the fictional full NORMA basket with repeated items, deposit and dot-decimal OCR', () => {
  const clean = receipt('NORMA', 'Berlin', 'BUDWEISER Premium Lager', '4 x 0,99 € 3,96 € B',
    'MW-Pfand 1 Flasche', '4 x 0,08 0,32 € B', 'Nürnberger Oblaten- 2,89 € A',
    'Mix Max Kleinkuchen 2,49 € A', 'Dominosteine Zartbitter 2,99 € A', 'Baguette-Brötchen',
    '2 x 0,59 € 1,18 € A', 'Einkaufswert 13,83 €', 'Sat. PP 3,86 €', 'Summe 13,83 €',
    'Artikel 9', 'Gegeben', 'MasterCard 13,83 €', 'MwSt Übersicht', 'A 7,00 % 8,93 € 0,62 €',
    'B 19,00 % 3,60 € 0,68 €', 'KUNDENBELEG', 'Kartenzahlung', 'Debit Mastercard', 'EUR 13,83');
  for (const raw of [clean, clean.replaceAll(',', '.').replace('NORMA', 'N0RMA')]) {
    const parsed = parseReceipt(raw);
    expect(parsed).toMatchObject({ retailer:'NORMA', date:null, totalCents:1383, subtotalCents:1383, reconciled:true, rawText:raw });
    expect(parsed.items.map(item => [item.kind,item.quantity,item.amountCents])).toEqual([
      ['product',4,396],['deposit',4,32],['product',null,289],['product',null,249],['product',null,299],['product',2,118]
    ]);
  }
  expect(parseReceipt(clean.replace('NORMA','Unreadable'), { retailerOverride:'NORMA' }).totalCents).toBe(1383);
});

it('preserves explicit adjustments after Einkaufswert for manual reconciliation', () => {
  const result = parseReceipt(receipt('NORMA', 'Reis 3,00 € A', 'Einkaufswert 3,00 €',
    'Gesamtgutschein 1,00- € A', 'Damaged footer 0,40 €', 'Summe 2,00 €'));
  expect(result.items.map(item => [item.kind,item.amountCents])).toEqual([['product',300],['discount',-100]]);
  expect(result.totalCents).toBeNull();
  expect(result.reconciled).toBe(false);
});

describe('NORMA printed quantity and currency evidence',()=>{
 it('reconciles separated quantity and attached tax tags without inventing fields',()=>{
  const parsed=parseReceipt(receipt('NORMA','1 BUDWEISER Premi um Lager','4×0,99 € 3,96 €B','MW-Pfand 1 Flasche 0,32 € B','4 × 0,08','Nürnberger Obl aten- 2,89 € A','Mix Max Kleinkuchen 2,49 €A','Dominosteine Zartbitter 2,99 € A','Baguette-Brötchen','2× 0,59 € 1.18€A','Einkaufswert 13,83 €','Summe 13,83 €','Artikel','9','Gegeben','MasterCard','13.83 €'));
  expect(parsed).toMatchObject({retailer:'NORMA',date:null,totalCents:1383,subtotalCents:1383,reconciled:true});
  expect(parsed.items.map(i=>[i.description,i.amountCents,i.quantity])).toEqual([['1 BUDWEISER Premi um Lager',396,4],['MW-Pfand 1 Flasche',32,4],['Nürnberger Obl aten-',289,null],['Mix Max Kleinkuchen',249,null],['Dominosteine Zartbitter',299,null],['Baguette-Brötchen',118,2]]);
  expect(parsed.items[1]).toMatchObject({kind:'deposit',unitPriceCents:8});
 });
 it('keeps six printed merchandise lines but refuses damaged final total, never books a subtotal',()=>{
  const parsed=parseReceipt(receipt('NORMA','C BUDWEISER Premi um Lager','4 ×0,99 € 3,96 € B','Mw-Pfand 1 Flasche','4 × 0,08 0,32 € B','Nürnberger Obl aten- 2,89 € A','Mix Max Kleinkuchen 2,49 €A','Dominosteine Zartbitter 2.99 € A','Baguette-Brötchen','2× 0,59 € 1.18€A','1 Einkaufswert 13,83 €','Summe 13,836','Artikel 9','Gegeben','MasterCard 13.83 €'));
  expect(parsed.items.map(i=>i.amountCents)).toEqual([396,32,289,249,299,118]);
  expect(parsed).toMatchObject({subtotalCents:1383,totalCents:null,reconciled:false});expect(parsed.unparsedLines).toContain('Summe 13,836');
 });
 it('preserves real numeric brand names and refuses incorrect deposit multiplication',()=>{
  const brands=parseReceipt(receipt('NORMA','7 Days','2×1,00 € 2,00 €A','3 Glocken','2 × 1,00 € 2,00 € B','Summe 4,00 €'));
  expect(brands.items.map(i=>i.description)).toEqual(['7 Days','3 Glocken']);expect(brands.reconciled).toBe(true);
  const incorrect=parseReceipt(receipt('NORMA','Pfand 0,32 € B','4 × 0,09','Summe 0,32 €'));
  expect(incorrect.items).toHaveLength(1);expect(incorrect.items[0].quantity).toBeNull();expect(incorrect.reconciled).toBe(false);
 });
});
