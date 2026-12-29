import { expect, it } from 'vitest';
import { canonicalPackageMeasure, comparablePackagePrice, receiptQuantityMatches } from '../../src/domain/packageMeasure.js';
import { parseReceipt } from '../../src/domain/receipts/receiptParser.js';
import { createNormalizedReceiptDraft } from '../../src/domain/receipts/normalizedReceiptDraft.js';

it('normalizes decimal mass and volume inputs exactly without changing units by accident', () => {
  expect(canonicalPackageMeasure('1,001','kg')).toEqual({size:1001,unit:'g'});
  expect(canonicalPackageMeasure('0.075','kg')).toEqual({size:75,unit:'g'});
  expect(canonicalPackageMeasure('0,625','l')).toEqual({size:625,unit:'ml'});
  expect(canonicalPackageMeasure('0.075','g')).toEqual({size:0.075,unit:'g'});
  expect(canonicalPackageMeasure('2.5','pieces')).toBeNull();
  for (const size of ['', 'NaN', '  ', '0', '-1', '1,2.3', '99999999999999999999999']) expect(canonicalPackageMeasure(size,'kg')).toBeNull();
  expect(canonicalPackageMeasure(1,'unknown')).toBeNull();
});

it('computes comparable prices from the complete package count and paid line amount', () => {
  expect(comparablePackagePrice(240,'0.5','kg',2)).toEqual({unitCents:240,unit:'kg'});
  expect(comparablePackagePrice(150,'0.625','l',1)).toEqual({unitCents:240,unit:'l'});
  expect(comparablePackagePrice(300,3,'pieces',2)).toEqual({unitCents:50,unit:'piece'});
  expect(comparablePackagePrice(150,'', 'kg',1)).toBeNull();
  expect(comparablePackagePrice(150,0.5,'kg',0)).toBeNull();
  expect(receiptQuantityMatches({quantity:250,unit:'g',unitPriceUnit:'kg',unitPriceCents:600,amountCents:150})).toBe(true);
  expect(receiptQuantityMatches({quantity:250,unit:'g',unitPriceUnit:'l',unitPriceCents:600,amountCents:150})).toBe(false);
});

it('recognizes printed measured units and rates independently despite different scales', () => {
  const parsed=parseReceipt('MARKT\nGemüse 1,50 EUR\n250 g x 6,00 EUR/kg\nGetränk 1,50 EUR\n0,625 l x 2,40 EUR/l\nSUMME 3,00 EUR');
  expect(parsed.reconciled).toBe(true);
  expect(parsed.items[0]).toMatchObject({quantity:250,unit:'g',unitPriceUnit:'kg',unitPriceCents:600,amountCents:150});
  expect(createNormalizedReceiptDraft(parsed).lines.map(l=>[l.packageCount,l.packSize,l.packUnit])).toEqual([['1','250','g'],['1','625','ml']]);
  const wrong=parseReceipt('MARKT\nGemüse 1,50 EUR\n0,250 kg x 6,00 EUR/l\nSUMME 1,50 EUR');
  expect(wrong.items[0].quantity).toBeNull();
  expect(createNormalizedReceiptDraft(wrong).lines[0].packSize).toBe('');
});
