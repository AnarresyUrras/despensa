import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { matchReceiptProduct } from '../../src/domain/receipts/productMatcher.js';

const item = description => ({ kind: 'product', description });
const milk = { id: 'milk', name: 'Milch' };
const bioMilk = {
  id: 'bio-milk', name: 'Bio Vollmilch',
  receiptAliases: [{ retailer: 'REWE', description: 'BIO VOLLMLCH 1L' }]
};

describe('receipt product matching', () => {
  it('matches an exact name ignoring case and whitespace', () => {
    assert.deepEqual(matchReceiptProduct(item('  BIO   VOLLMILCH '), 'LIDL', [milk, bioMilk]),
      { productId: 'bio-milk', source: 'name' });
  });

  it('uses a previously confirmed retailer-specific alias', () => {
    assert.deepEqual(matchReceiptProduct(item('bio vollmlch 1l'), ' Rewe ', [milk, bioMilk]),
      { productId: 'bio-milk', source: 'alias' });
  });

  it('does not reuse aliases from a different or unknown retailer', () => {
    for (const retailer of ['LIDL', null]) {
      assert.deepEqual(matchReceiptProduct(item('BIO VOLLMLCH 1L'), retailer, [bioMilk]),
        { productId: null, source: 'unmatched' });
    }
  });

  it('prefers an explicitly confirmed alias over an exact name', () => {
    const other = { id: 'other', name: 'BIO VOLLMLCH 1L' };
    assert.deepEqual(matchReceiptProduct(item(other.name), 'REWE', [other, bioMilk]),
      { productId: 'bio-milk', source: 'alias' });
  });

  it('does not choose between duplicate names or conflicting aliases', () => {
    const duplicate = { ...bioMilk, id: 'duplicate' };
    for (const description of ['Bio Vollmilch', 'BIO VOLLMLCH 1L']) {
      assert.deepEqual(matchReceiptProduct(item(description), 'REWE', [bioMilk, duplicate]),
        { productId: null, source: 'ambiguous' });
    }
  });

  it('does not guess partial names or OCR misspellings', () => {
    for (const description of ['MIL', 'M1LCH', '']) {
      assert.deepEqual(matchReceiptProduct(item(description), 'REWE', [milk]),
        { productId: null, source: 'unmatched' });
    }
  });

  it('never matches non-stock receipt lines', () => {
    for (const kind of ['deposit', 'discount', 'return']) {
      assert.deepEqual(matchReceiptProduct({ kind, description: 'Milch' }, 'REWE', [milk]),
        { productId: null, source: 'not-product' });
    }
  });

  it('cannot match an alias for a product absent from the current catalog', () => {
    assert.deepEqual(matchReceiptProduct(item('BIO VOLLMLCH 1L'), 'REWE', [milk]),
      { productId: null, source: 'unmatched' });
  });

  it('ignores malformed aliases and catalog records without stable IDs', () => {
    const malformed = { id: 'valid', name: 'Other', receiptAliases: [null, {}, { retailer: 'REWE' }] };
    assert.deepEqual(matchReceiptProduct(item('Milch'), 'REWE', [{ name: 'Milch' }, malformed]),
      { productId: null, source: 'unmatched' });
  });
});
