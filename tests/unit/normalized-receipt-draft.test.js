import { describe, expect, it } from 'vitest';
import { createNormalizedReceiptDraft } from '../../src/domain/receipts/normalizedReceiptDraft.js';

describe('normalized receipt draft', () => {
  const receipt = {
    retailer: 'REWE', date: '2026-12-19', totalCents: 450,
    items: [
      { kind: 'product', description: 'Rice', amountCents: 500, quantity: 2 },
      { kind: 'discount', description: 'Coupon', amountCents: -50 }
    ]
  };
  it('preserves receipt evidence without guessing inventory assignments', () => {
    let next = 0;
    const draft = createNormalizedReceiptDraft(receipt, () => String(++next));
    expect(draft).toMatchObject({
      id: '2', store: 'REWE', date: '2026-12-19',
      expectedTotal: '4.50', coupon: '0.50',
      lines: [{ id: '1', description: 'Rice', amount: '5.00',
        destination: '', productId: '', packageCount: '', packUnit: '' }]
    });
  });
  it('keeps missing OCR totals empty for explicit review', () => {
    expect(createNormalizedReceiptDraft({ ...receipt, totalCents: null }, () => 'id').expectedTotal).toBe('');
  });
  it('rejects returns instead of silently counting them as expenses', () => {
    expect(() => createNormalizedReceiptDraft({
      ...receipt, items: [{ kind: 'return', amountCents: -100 }]
    }, () => 'id')).toThrow();
  });
});
