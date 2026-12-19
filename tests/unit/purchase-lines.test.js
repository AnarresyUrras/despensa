import { describe, expect, test } from 'vitest';
import { createPurchaseLine } from '../../src/domain/purchaseLines.js';

const base = {
  id: 'line-1', description: 'Rice', productId: 'product-1', locationId: 'location-1',
  packageCount: 3, packSize: 500, packUnit: 'g', amountCents: 450
};

describe('canonical purchase lines', () => {
  test('captures package metadata and promotional savings', () => {
    expect(createPurchaseLine({ ...base, onOffer: true, referenceAmountCents: 600 }))
      .toEqual({ ...base, onOffer: true, referenceAmountCents: 600, savingsCents: 150 });
  });

  test('does not invent savings without a regular price', () => {
    expect(createPurchaseLine({ ...base, onOffer: true }).savingsCents).toBeNull();
    expect(createPurchaseLine(base).onOffer).toBeNull();
  });

  test('does not report negative savings', () => {
    expect(createPurchaseLine({ ...base, onOffer: true, referenceAmountCents: 400 }).savingsCents).toBe(0);
  });

  test.each([
    { id: '' }, { description: ' ' }, { amountCents: -1 }, { amountCents: 1.5 },
    { amountCents: Number.MAX_SAFE_INTEGER + 1 }, { packageCount: 0 },
    { packageCount: 1.5 }, { packSize: 0 }, { packSize: Infinity },
    { packUnit: 'kg' }, { packUnit: 'pieces', packSize: 1.5 },
    { locationId: null }, { productId: '' }, { onOffer: 'true' },
    { referenceAmountCents: 600, onOffer: false },
    { referenceAmountCents: -1, onOffer: true },
    { packageCount: Number.MAX_SAFE_INTEGER, packSize: 2 }
  ])('rejects invalid line metadata: %j', fields => {
    expect(() => createPurchaseLine({ ...base, ...fields })).toThrow();
  });

  test('accepts expense-only lines without inventory metadata', () => {
    expect(createPurchaseLine({ id: 'snack', description: ' Sandwich ', amountCents: 350 }))
      .toEqual({
        id: 'snack', description: 'Sandwich', amountCents: 350, productId: null,
        locationId: null, packageCount: null, packSize: null, packUnit: null,
        onOffer: null, referenceAmountCents: null, savingsCents: null
      });
  });

  test.each([{ locationId: 'location-1' }, { packageCount: 1 }, { packSize: 500 },
    { packUnit: 'g' }, { referenceAmountCents: 500, onOffer: true }])(
    'rejects inventory metadata on expense-only lines: %j', fields => {
      expect(() => createPurchaseLine({ id: 'snack', description: 'Sandwich', amountCents: 350, ...fields })).toThrow();
    }
  );

  test.each(['g', 'ml', 'pieces'])('accepts canonical unit %s', packUnit => {
    expect(createPurchaseLine({ ...base, packUnit }).packUnit).toBe(packUnit);
  });
});
