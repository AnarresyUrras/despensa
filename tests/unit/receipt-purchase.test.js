import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { parseReceipt } from '../../src/domain/receipts/receiptParser.js';
import { createReceiptReview } from '../../src/domain/receipts/receiptReview.js';
import { prepareReceiptPurchase } from '../../src/domain/receipts/receiptPurchase.js';

const catalog = [{ id: 'milk', name: 'Milch', defaultLocation: 'Kühlschrank' }];
const locations = [{ id: 'fridge', name: 'Kühlschrank' }, { id: 'pantry', name: 'Schrank 1' }];
const makeReview = () => {
  const review = createReceiptReview(parseReceipt('REWE\n12.12.2026\n2 x MILCH 2,98\nPFAND 0,25\nRABATT -0,50\nSUMME 2,73'), catalog, locations);
  review.items[0].unit = 'Stk';
  return review;
};
const prepare = review => prepareReceiptPurchase(review, catalog, locations);

describe('receipt purchase input', () => {
  it('prepares exact signed cents and confirmed product references without changing the draft', () => {
    const review = makeReview();
    const before = structuredClone(review);
    const payload = prepare(review);
    assert.deepEqual(review, before);
    assert.equal(payload.totalCents, 273);
    assert.equal(payload.retailer, 'REWE');
    assert.equal(payload.date, '2026-12-12');
    assert.deepEqual(payload.items[0], {
      description: 'MILCH', sourceDescription: 'MILCH', kind: 'product',
      amountCents: 298, destination: 'existing', productId: 'milk',
      quantity: 2, unit: 'Stück', location: 'Kühlschrank'
    });
    assert.deepEqual(payload.items.slice(1).map(item => [item.kind, item.amountCents, item.destination]), [
      ['deposit', 25, 'expense'], ['discount', -50, 'expense']
    ]);
    assert.equal('quantity' in payload.items[1], false);
  });
  it('keeps a confirmed location ID across a rename and rejects deleted or ambiguous locations', () => {
    const review = makeReview();
    assert.equal(review.items[0].locationId, 'fridge');
    const renamed = [{ id: 'fridge', name: 'Milk shelf' }, locations[1]];
    assert.equal(prepareReceiptPurchase(review, catalog, renamed).items[0].location, 'Milk shelf');
    assert.throws(() => prepareReceiptPurchase(review, catalog, [locations[1]]), RangeError);
    assert.throws(() => prepareReceiptPurchase(review, catalog, [...locations, { id: 'other', name: 'Kühlschrank' }]), RangeError);
    assert.equal(review.items[0].locationId, 'fridge');
  });

  it('keeps the original OCR alias when a description is corrected', () => {
    const review = makeReview();
    review.items[0].description = 'Bio Milch';
    assert.equal(prepare(review).items[0].sourceDescription, 'MILCH');
    assert.equal(prepare(review).items[0].description, 'Bio Milch');
  });
  it('preserves explicitly reviewed measured quantities without treating them as pack counts', () => {
    const review = makeReview();
    Object.assign(review.items[0], { quantity: '0,450', unit: 'kg' });
    const item = prepare(review).items[0];
    assert.equal(item.quantity, 0.45);
    assert.equal(item.unit, 'kg');
  });
  it('supports new products and expense-only products without creating any data', () => {
    const review = makeReview();
    Object.assign(review.items[0], { destination: 'new', productId: '', locationId: 'pantry' });
    assert.equal(prepare(review).items[0].destination, 'new');
    assert.equal('productId' in prepare(review).items[0], false);
    Object.assign(review.items[0], { destination: 'expense', quantity: '', unit: '', locationId: '' });
    assert.equal(prepare(review).items[0].destination, 'expense');
    assert.equal('quantity' in prepare(review).items[0], false);
  });
  it('rejects mismatched totals, missing dates and impossible dates', () => {
    for (const changes of [{ total: '2,74' }, { date: '' }, { date: '2026-02-30' }, { retailer: ' ' }]) {
      assert.throws(() => prepare({ ...makeReview(), ...changes }), RangeError);
    }
  });
  it('rejects unknown product IDs, locations and unresolved destinations', () => {
    for (const changes of [{ productId: 'missing' }, { locationId: 'missing' }, { destination: '' }]) {
      const review = makeReview();
      Object.assign(review.items[0], changes);
      assert.throws(() => prepare(review), RangeError);
    }
  });
  it('rejects missing quantities, invalid units and fractional package counts', () => {
    for (const changes of [{ quantity: '' }, { quantity: '0' }, { quantity: '1e2' }, { quantity: '0,5' }, { unit: '' }, { unit: 'unknown' }]) {
      const review = makeReview();
      Object.assign(review.items[0], changes);
      assert.throws(() => prepare(review), RangeError);
    }
  });
  it('does not turn a non-stock line into inventory and rejects invalid product amounts', () => {
    const review = makeReview();
    Object.assign(review.items[1], { destination: 'existing', productId: 'milk', quantity: '2', unit: 'Stk' });
    assert.throws(() => prepare(review), RangeError);
    const invalid = makeReview();
    invalid.items[0].amount = '-2,98';
    invalid.total = '-3,23';
    assert.throws(() => prepare(invalid), RangeError);
  });
});
