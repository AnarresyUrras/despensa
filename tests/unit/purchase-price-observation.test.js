import { describe, expect, it } from 'vitest';
import { createPurchasePriceObservation } from '../../src/domain/purchasePriceObservation.js';
import { calculateRegularPurchasePrice } from '../../src/domain/regularPurchasePrice.js';

const line = {
  productId: 'product-rice', retailer: 'REWE', packageCount: 3,
  packSize: 500, packUnit: 'g', amountCents: 270, onOffer: false
};

describe('createPurchasePriceObservation', () => {
  it.each([
    ['g', 500, 3, 'kg', 1.5],
    ['ml', 750, 4, 'l', 3],
    ['pieces', 10, 2, 'piece', 20]
  ])('normalizes %s package quantities', (packUnit, packSize, packageCount, unit, quantity) => {
    expect(createPurchasePriceObservation({ ...line, packUnit, packSize, packageCount }))
      .toEqual({ productId: line.productId, retailer: 'REWE', unit, quantity,
        amountCents: 270, onOffer: false });
  });

  it.each([
    { packSize: null }, { packSize: 0 }, { packUnit: 'unknown' },
    { packUnit: 'pieces', packSize: 1.5 }, { packageCount: 0 },
    { packageCount: 1.5 }, { amountCents: -1 }, { onOffer: undefined },
    { productId: '' }, { retailer: ' ' }
  ])('rejects invalid purchase metadata: %j', overrides => {
    expect(() => createPurchasePriceObservation({ ...line, ...overrides })).toThrow(TypeError);
  });

  it('rejects overflowing physical quantities', () => {
    expect(() => createPurchasePriceObservation({
      ...line, packageCount: Number.MAX_SAFE_INTEGER, packSize: 2
    })).toThrow(RangeError);
  });

  it('combines normalized quantities and excludes promotional purchases', () => {
    const observations = [
      { ...line, packageCount: 4, amountCents: 240 },
      { ...line, packageCount: 2, amountCents: 180 },
      { ...line, packageCount: 2, amountCents: 99, onOffer: true }
    ].map(createPurchasePriceObservation);
    expect(calculateRegularPurchasePrice(observations)).toBe(140);
  });
});
