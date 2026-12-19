import { describe, expect, test } from 'vitest';
import { fromNormalizedRows } from '../../src/domain/normalizedHousehold.js';
import { createDefaultStorageLocations } from '../../src/domain/storageLocations.js';
import { planNormalizedPurchase } from '../../src/domain/normalizedPurchaseChanges.js';

const householdId = 'household-test';
const [location, secondLocation] = createDefaultStorageLocations();
const product = {
  id: 'product-00000000-0000-4000-8000-000000000001', name: 'Rice', ean: '',
  categoryId: null, defaultLocationId: location.id, packSize: 500, packUnit: 'g', stockUnit: 'packages'
};
const stock = { id: 'stock-1', productId: product.id, locationId: location.id,
  closed: 2, opened: 1, openedRemaining: 150, min: 2, notes: 'Keep dry' };
const retailer = { id: 'retailer-00000000-0000-4000-8000-000000000001', name: 'Rewe', aliases: ['Rewe'] };
const row = (kind, data) => ({ household_id: householdId, id: data.id, kind, data });
const fixture = () => fromNormalizedRows([
  row('location', location), row('location', secondLocation), row('product', product),
  row('stock', stock), row('retailer', retailer)
], householdId);
const line = { id: 'rice', description: 'Rice', productId: product.id, locationId: location.id,
  packageCount: 3, packSize: 500, packUnit: 'g', amountCents: 450 };
const snack = { id: 'snack', description: 'Sandwich', amountCents: 350 };
const purchase = { id: 'purchase-1', date: '2026-12-01', store: 'Rewe',
  retailerId: retailer.id, totalCents: 800, lines: [line, snack] };

describe('normalized purchase changes', () => {
  test('increments closed packages while preserving opened stock and expense-only lines', () => {
    const source = fixture();
    const before = structuredClone(source);
    const result = planNormalizedPurchase(source, purchase);
    expect(result.snapshot.stock).toEqual([{ ...stock, closed: 5 }]);
    expect(result.snapshot.purchases[0].lines[1].productId).toBeNull();
    expect(result.changes.upserts.map(entry => entry.kind).sort()).toEqual(['purchase', 'stock']);
    expect(result.changes.deletedIds).toEqual([]);
    expect(source).toEqual(before);
  });

  test('accumulates repeated lines at the same location', () => {
    const result = planNormalizedPurchase(fixture(), {
      ...purchase, totalCents: 900, lines: [line, { ...line, id: 'rice-2' }]
    });
    expect(result.snapshot.stock[0].closed).toBe(8);
  });

  test('creates a separate placement without changing the product default', () => {
    const result = planNormalizedPurchase(fixture(), {
      ...purchase, lines: [{ ...line, locationId: secondLocation.id }, snack]
    }, { createStockId: () => 'stock-2' });
    expect(result.snapshot.stock).toEqual([stock, expect.objectContaining({
      id: 'stock-2', locationId: secondLocation.id, closed: 3, opened: 0
    })]);
    expect(result.snapshot.products).toEqual([product]);
  });

  test('creates a new product and its first placement', () => {
    const next = { ...product, id: 'product-00000000-0000-4000-8000-000000000002', name: 'Pasta' };
    const result = planNormalizedPurchase(fixture(), {
      ...purchase, lines: [{ ...line, productId: next.id, description: 'Pasta' }, snack]
    }, { newProducts: [next], createStockId: () => 'stock-2' });
    expect(result.snapshot.products).toEqual([product, next]);
    expect(result.snapshot.stock[1]).toMatchObject({ productId: next.id, closed: 3 });
  });

  test.each([{ packSize: 1000 }, { locationId: 'missing' }, { productId: 'missing' }])(
    'rejects inconsistent inventory metadata without mutating the source: %j', fields => {
      const source = fixture();
      const before = structuredClone(source);
      expect(() => planNormalizedPurchase(source, {
        ...purchase, lines: [line, { ...line, id: 'invalid', ...fields }], totalCents: 900
      })).toThrow();
      expect(source).toEqual(before);
    }
  );

  test('captures savings from previous purchases without changing historical records', () => {
    const regular = planNormalizedPurchase(fixture(), {
      ...purchase, lines: [{ ...line, onOffer: false }, snack]
    }).snapshot;
    const before = structuredClone(regular);
    const promotional = planNormalizedPurchase(regular, {
      ...purchase, id: 'purchase-2', totalCents: 300,
      lines: [{ ...line, amountCents: 300, onOffer: true, referenceAmountCents: 9999 }]
    }).snapshot;
    expect(promotional.purchases[1].lines[0]).toMatchObject({
      referenceAmountCents: 450, savingsCents: 150
    });
    expect(promotional.purchases[0]).toEqual(before.purchases[0]);
    expect(promotional.stock[0].closed).toBe(8);
    expect(regular).toEqual(before);
  });

  test('does not use regular lines from the current receipt as price history', () => {
    const regular = { ...line, onOffer: false };
    const promotional = { ...line, id: 'promo', amountCents: 300, onOffer: true };
    for (const lines of [[regular, promotional], [promotional, regular]]) {
      const result = planNormalizedPurchase(fixture(), {
        ...purchase, lines, totalCents: 750
      }).snapshot;
      expect(result.purchases[0].lines.find(entry => entry.id === 'promo')).toMatchObject({
        referenceAmountCents: null, savingsCents: null
      });
      expect(result.stock[0].closed).toBe(8);
    }
  });

  test('rejects duplicate purchase identity', () => {
    const { snapshot } = planNormalizedPurchase(fixture(), purchase);
    expect(() => planNormalizedPurchase(snapshot, purchase)).toThrow('Purchase identity already exists');
  });

  test('rejects a colliding stock identity', () => {
    expect(() => planNormalizedPurchase(fixture(), {
      ...purchase, lines: [{ ...line, locationId: secondLocation.id }, snack]
    }, { createStockId: () => stock.id })).toThrow();
  });
});
