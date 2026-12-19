import { describe, expect, test } from 'vitest';
import { findRegularPurchasePrice, snapshotPurchaseSavings } from '../../src/domain/purchasePriceHistory.js';

const line = { id: 'rice', description: 'Rice', productId: 'product-1', locationId: 'location-1',
  packageCount: 1, packSize: 500, packUnit: 'g', amountCents: 120, onOffer: false };
const purchase = (retailerId, ...lines) => ({ retailerId, lines });
const history = [
  purchase('rewe', line, { ...line, packageCount: 4, amountCents: 400 }),
  purchase('rewe', { ...line, amountCents: 80, onOffer: true }),
  purchase('rewe', { ...line, amountCents: 20, onOffer: null }),
  purchase('lidl', { ...line, packageCount: 2, amountCents: 180 }),
  purchase('rewe', { ...line, productId: 'other', amountCents: 900 }),
  purchase('rewe', { ...line, packUnit: 'ml', amountCents: 900 }),
  { retailerId: 'rewe', totalCents: 9999, lines: [] }
];
const query = { productId: line.productId, retailerId: 'rewe', packUnit: 'g' };

describe('purchase price history', () => {
  test('weights regular purchases by physical quantity and filters unrelated observations', () => {
    expect(findRegularPurchasePrice(history, query)).toEqual({
      unitPriceCents: 208, unit: 'kg', scope: 'retailer'
    });
  });

  test('falls back to all retailers only when local history is missing', () => {
    expect(findRegularPurchasePrice(history, { ...query, retailerId: 'aldi' })).toEqual({
      unitPriceCents: 200, unit: 'kg', scope: 'all-retailers'
    });
  });

  test('uses stable retailer identities instead of store labels', () => {
    expect(findRegularPurchasePrice(history.map(entry => ({ ...entry, store: 'Renamed' })), query))
      .toEqual(findRegularPurchasePrice(history, query));
  });

  test('returns no reference for promotions and unknown promotion status alone', () => {
    expect(findRegularPurchasePrice(history.slice(1, 3), query)).toBeNull();
  });

  test('captures savings independently of subsequent history', () => {
    const input = { ...line, packageCount: 3, amountCents: 240, onOffer: true };
    const saved = snapshotPurchaseSavings(history, 'rewe', input);
    expect(saved).toMatchObject({ referenceAmountCents: 312, savingsCents: 72 });
    const later = [...history, purchase('rewe', { ...line, amountCents: 500 })];
    expect(snapshotPurchaseSavings(later, 'rewe', input).referenceAmountCents).not.toBe(312);
    expect(saved.savingsCents).toBe(72);
  });

  test('keeps unknown savings distinct from zero', () => {
    expect(snapshotPurchaseSavings([], 'rewe', { ...line, onOffer: true }).savingsCents).toBeNull();
    expect(snapshotPurchaseSavings(history, 'rewe', { ...line, onOffer: true }).savingsCents).toBe(0);
    expect(snapshotPurchaseSavings(history, 'rewe', line).savingsCents).toBeNull();
  });

  test.each([['ml', 500, 'l'], ['pieces', 5, 'piece']])(
    'normalizes %s to the correct reference unit', (packUnit, packSize, unit) => {
      const entry = { ...line, packUnit, packSize };
      expect(findRegularPurchasePrice([purchase('rewe', entry)], { ...query, packUnit }))
        .toEqual({ unitPriceCents: packUnit === 'ml' ? 240 : 24, unit, scope: 'retailer' });
    }
  );

  test('rounds the reference amount only after multiplying by purchased quantity', () => {
    const previous = purchase('rewe', { ...line, packSize: 300, amountCents: 100 });
    const saved = snapshotPurchaseSavings([previous], 'rewe', {
      ...line, packSize: 200, amountCents: 50, onOffer: true
    });
    expect(saved.referenceAmountCents).toBe(67);
    expect(saved.savingsCents).toBe(17);
  });
});
