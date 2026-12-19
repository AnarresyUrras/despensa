import { describe, expect, it } from 'vitest';
import { parseReceipt } from '../../src/domain/receipts/receiptParser.js';
import { createReceiptReview, reviewAmount, reviewTotals } from '../../src/domain/receipts/receiptReview.js';

const locations = [{ id: 'fridge', name: 'Kühlschrank' }];
const catalog = [{ id: 'milk', name: 'Milch', defaultLocation: 'Kühlschrank' }];

describe('receipt review draft', () => {
  it('preselects the exact match, preserves unknown quantities and keeps deposits out of stock', () => {
    const review = createReceiptReview(parseReceipt('REWE\n12.12.2026\nMILCH 1,49\nPFAND 0,25\nSUMME 1,74'), catalog, locations);
    expect(review.items[0]).toMatchObject({ productId: 'milk', destination: 'existing', locationId: 'fridge', quantity: '' });
    expect(review.items[1]).toMatchObject({ kind: 'deposit', destination: 'expense', productId: '' });
    expect(reviewTotals(review)).toEqual({ differenceCents: 0, reconciled: true });
  });
  it('leaves missing fields and unknown products unassigned', () => {
    const review = createReceiptReview(parseReceipt('BROT 2,00'), catalog, locations);
    expect(review).toMatchObject({ retailer: '', date: '', total: '' });
    expect(review.items[0]).toMatchObject({ destination: '', productId: '', locationId: '' });
    expect(reviewTotals(review).reconciled).toBe(false);
  });
  it('recomputes discrepancies after editing a line', () => {
    const review = createReceiptReview(parseReceipt('MILCH 1,49\nSUMME 1,49'), catalog, locations);
    review.items[0].amount = '1,50';
    expect(reviewTotals(review)).toEqual({ differenceCents: -1, reconciled: false });
    review.items[0].amount = '1,49';
    expect(reviewTotals(review).reconciled).toBe(true);
  });
  it('parses cents exactly and rejects invalid amounts', () => {
    expect(reviewAmount('0,29')).toBe(29);
    expect(reviewAmount('-1.2')).toBe(-120);
    for (const invalid of ['', 'NaN', '1,234', '1e2']) expect(reviewAmount(invalid)).toBeNull();
  });
});
