import { describe, expect, test } from 'vitest';
import { defaultCategories } from '../../src/domain/householdData.js';
import { deriveMigrationId } from '../../src/domain/migrationIdentity.js';
import { planProductNormalization } from '../../src/domain/productNormalization.js';

const catalog = (overrides = {}) => ({
  id: 'offer-1', name: 'Fictional spaghetti', ean: '1234567890123',
  packSize: 0.5, unit: 'kg', defaultLocation: 'Schrank 1',
  usualPrice: 1.99, bestPrice: 0.99, targetPrice: 1.29,
  priceHistory: [{ price: 0.99 }], ...overrides
});
const stock = (overrides = {}) => ({
  id: 'stock-1', name: 'Fictional spaghetti', ean: '1234567890123',
  location: 'Schrank 1', unit: 'Packungen', packSize: 500, packUnit: 'g',
  closed: 4, opened: 1, openedRemaining: 150, remainingEstimated: true,
  min: 2, expiry: '', notes: '', ...overrides
});
const snapshot = (overrides = {}) => ({
  categories: defaultCategories(), catalog: [], stock: [], ...overrides
});

describe('BUG-143: independent product registry migration preflight', () => {
  test('plans a single product for linked stock rows in different locations and a price record', async () => {
    const source = snapshot({
      catalog: [catalog()],
      stock: [stock({ productId: 'offer-1' }),
        stock({ id: 'stock-2', productId: 'offer-1', location: 'Schrank 2' })],
      shopping: [{ id: 'shopping-1', stockId: 'stock-1' }],
      purchases: [{ id: 'purchase-1', productId: 'offer-1' }],
      freezerMeals: [{ id: 'meal-1', ingredients: [{ stockId: 'stock-1', productId: 'offer-1' }] }]
    });
    const before = structuredClone(source);
    const plan = await planProductNormalization(source);
    const id = await deriveMigrationId('product', 'catalog', 'offer-1');
    const [first, second] = plan.locations;
    expect(plan.products).toEqual([{
      id, name: 'Fictional spaghetti', ean: '1234567890123', categoryId: null,
      defaultLocationId: first.id, packSize: 500, packUnit: 'g', stockUnit: 'packages'
    }]);
    expect(plan.stockBindings).toEqual([
      { id: 'stock-1', productId: id, locationId: first.id },
      { id: 'stock-2', productId: id, locationId: second.id }
    ]);
    expect(plan.catalogBindings).toEqual([{ id: 'offer-1', productId: id }]);
    expect(plan.unresolved).toEqual([]);
    expect(source).toEqual(before);
    expect(await planProductNormalization(source)).toEqual(plan);
  });

  test('does not require a price record for a stock-only product or a stock row for a catalog-only product', async () => {
    const plan = await planProductNormalization(snapshot({
      stock: [stock({ ean: '', name: 'Fictional rice' })],
      catalog: [catalog()]
    }));
    expect(plan.products).toHaveLength(2);
    expect(plan.stockBindings[0].productId).not.toBe(plan.catalogBindings[0].productId);
    expect(plan.products.find(p => p.name === 'Fictional rice')).toMatchObject({
      categoryId: null, stockUnit: 'packages', defaultLocationId: null
    });
    expect(plan.products.find(p => p.name === 'Fictional spaghetti').stockUnit).toBeNull();
    expect(plan.unresolved).toEqual([]);
  });

  test('does not deduplicate products solely by name', async () => {
    const plan = await planProductNormalization(snapshot({
      catalog: [catalog({ ean: '' })],
      stock: [stock({ ean: '' }), stock({ id: 'stock-2', ean: '' })]
    }));
    expect(plan.products).toHaveLength(3);
    expect(new Set(plan.stockBindings.map(x => x.productId)).size).toBe(2);
  });

  test.each([
    { name: 'Different name' }, { ean: 'different' }, { packSize: 1000 },
    { packSize: null, packUnit: null }
  ])('does not silently merge a conflicting explicit catalog reference: %j', async fields => {
    const plan = await planProductNormalization(snapshot({
      catalog: [catalog()], stock: [stock({ productId: 'offer-1', ...fields })]
    }));
    expect(plan.products).toHaveLength(2);
    expect(plan.stockBindings[0].productId).not.toBe(plan.catalogBindings[0].productId);
    expect(plan.unresolved).toContainEqual(expect.objectContaining({
      kind: 'stock', id: 'stock-1', field: 'productId', reason: 'conflicting-catalog-product'
    }));
  });

  test('keeps a dangling explicit reference under review instead of matching by barcode', async () => {
    const plan = await planProductNormalization(snapshot({
      catalog: [catalog()], stock: [stock({ productId: 'missing' })]
    }));
    expect(plan.products).toHaveLength(2);
    expect(plan.unresolved).toContainEqual(expect.objectContaining({
      kind: 'stock', id: 'stock-1', field: 'productId', reason: 'unknown-catalog-product'
    }));
  });

  test('does not infer package metadata when legacy catalog size was explicitly unknown', async () => {
    const plan = await planProductNormalization(snapshot({
      catalog: [catalog({ packSizeKnown: false })],
      stock: [stock({ productId: 'offer-1', packSize: null, packUnit: null })]
    }));
    expect(plan.products).toHaveLength(1);
    expect(plan.products[0]).toMatchObject({ packSize: null, packUnit: null });
    expect(plan.unresolved).toEqual([]);
  });

  test('matches an unlinked stock row to a unique exact barcode and known package', async () => {
    const plan = await planProductNormalization(snapshot({ catalog: [catalog()], stock: [stock()] }));
    expect(plan.stockBindings[0].productId).toBe(plan.catalogBindings[0].productId);
    expect(plan.unresolved).toEqual([]);
  });

  test('flags duplicate product barcodes even without a stock record', async () => {
    const plan = await planProductNormalization(snapshot({
      catalog: [catalog(), catalog({ id: 'offer-2' })]
    }));
    expect(plan.products).toHaveLength(2);
    expect(plan.unresolved.filter(x => x.reason === 'duplicate-product-barcode')).toHaveLength(2);
  });

  test('flags duplicate product barcodes with surrounding whitespace but does not guess identity', async () => {
    const plan = await planProductNormalization(snapshot({
      catalog: [catalog(), catalog({ id: 'offer-2', ean: ' 1234567890123 ' })]
    }));
    expect(plan.products).toHaveLength(2);
    expect(plan.unresolved.filter(x => x.reason === 'duplicate-product-barcode')).toHaveLength(2);
  });

  test('retains ambiguous barcode matches as separate products', async () => {
    const plan = await planProductNormalization(snapshot({
      catalog: [catalog(), catalog({ id: 'offer-2', packSize: 1000, unit: 'g' })],
      stock: [stock()]
    }));
    expect(plan.products).toHaveLength(3);
    expect(plan.unresolved).toContainEqual(expect.objectContaining({
      kind: 'stock', id: 'stock-1', field: 'productId', reason: 'ambiguous-barcode'
    }));
  });

  test('groups compatible stock-only barcode matches by stable identity without choosing an arbitrary location', async () => {
    const rows = [stock({ id: 'z', location: 'Schrank 1' }), stock({ id: 'a', location: 'Schrank 2' })];
    const plan = await planProductNormalization(snapshot({ stock: rows }));
    const reversed = await planProductNormalization(snapshot({ stock: [...rows].reverse() }));
    expect(plan.products).toHaveLength(1);
    expect(plan.products[0].defaultLocationId).toBeNull();
    expect(plan.products).toEqual(reversed.products);
    expect(plan.stockBindings[0].productId).toBe(plan.stockBindings[1].productId);
    expect(plan.unresolved).toEqual([]);
  });

  test('does not conflate distinct pack sizes in stock-only rows sharing a barcode', async () => {
    const plan = await planProductNormalization(snapshot({
      stock: [stock(), stock({ id: 'stock-2', packSize: 1000 })]
    }));
    expect(plan.products).toHaveLength(2);
    expect(plan.unresolved.filter(x => x.reason === 'conflicting-stock-barcode')).toHaveLength(2);
  });

  test('reports inconsistent stock counting units rather than selecting whichever appears first', async () => {
    const plan = await planProductNormalization(snapshot({
      catalog: [catalog()],
      stock: [stock({ productId: 'offer-1' }), stock({ id: 'stock-2', productId: 'offer-1', unit: 'Dosen' })]
    }));
    expect(plan.products).toHaveLength(3);
    expect(plan.unresolved.filter(x => x.reason === 'conflicting-stock-unit')).toHaveLength(2);
    expect(plan.products.find(x => x.id === plan.catalogBindings[0].productId).stockUnit).toBeNull();
  });

  test('reports invalid package metadata, unknown counting units and missing locations without mutating data', async () => {
    const source = snapshot({
      stock: [stock({ location: 'Deleted', packUnit: 'invalid', unit: 'custom-unit' })]
    });
    const before = structuredClone(source);
    const plan = await planProductNormalization(source);
    expect(plan.products[0]).toMatchObject({ packSize: null, packUnit: null, stockUnit: null, defaultLocationId: null });
    expect(plan.stockBindings[0].locationId).toBeNull();
    expect(plan.unresolved.map(x => x.reason)).toEqual(expect.arrayContaining([
      'unknown-name', 'invalid-package-metadata', 'unknown-stock-unit'
    ]));
    expect(source).toEqual(before);
  });

  test('rejects generated IDs that collide with legacy record IDs', async () => {
    const id = await deriveMigrationId('product', 'catalog', 'offer-1');
    await expect(planProductNormalization(snapshot({
      catalog: [catalog()], purchases: [{ id }]
    }))).rejects.toThrow('Migrated product ID collision');
  });
});

describe('BUG-143: retirement of the original seed catalogue', () => {
  const seed = overrides => catalog({ id: 'seed-1', ean: '', ...overrides });

  test('excludes audited unreferenced seeds without creating phantom products or location conflicts', async () => {
    const source = snapshot({
      catalog: Array.from({ length: 22 }, (_, i) =>
        seed({ id: 'seed-' + (i + 1), defaultLocation: 'Obsolete location',
          receiptAliases: [{ retailer: 'Mock shop', description: 'Mock alias' }] })),
      stock: [stock({ ean: '' })]
    });
    const before = structuredClone(source);
    const plan = await planProductNormalization(source, { catalogReferenceIds: [] });
    expect(plan.discardedCatalogIds).toHaveLength(22);
    expect(plan.catalogBindings).toEqual([]);
    expect(plan.products).toHaveLength(1);
    expect(plan.stockBindings).toHaveLength(1);
    expect(plan.unresolved).toEqual([]);
    expect(source).toEqual(before);
  });

  test.each([
    { stock: [stock({ productId: 'seed-1', ean: '' })] },
    { freezerMeals: [{ id: 'meal-1', ingredients: [{ catalogProductId: 'seed-1' }] }] },
    { purchases: [{ id: 'purchase-1', productId: 'seed-1' }] },
    { freezerLog: [{ id: 'log-1', nested: { entries: [{ id: 'seed-1' }] } }] },
    { freezerLog: [{ id: 'log-1', nested: { 'seed-1': true } }] }
  ])('retains a seed referenced anywhere in the snapshot: %j', async fields => {
    const plan = await planProductNormalization(snapshot({
      catalog: [seed()], ...fields
    }), { catalogReferenceIds: [] });
    expect(plan.discardedCatalogIds).toEqual([]);
    expect(plan.catalogBindings).toHaveLength(1);
    expect(plan.unresolved).toContainEqual({
      kind: 'catalog', id: 'seed-1', field: 'productId', reason: 'referenced-seed-catalog'
    });
  });

  test('protects operation references identified by the SQL audit', async () => {
    const plan = await planProductNormalization(snapshot({ catalog: [seed()] }), {
      catalogReferenceIds: ['seed-1']
    });
    expect(plan.discardedCatalogIds).toEqual([]);
    expect(plan.unresolved).toContainEqual(expect.objectContaining({ reason: 'referenced-seed-catalog' }));
  });

  test('keeps seeds without a completed reference audit', async () => {
    const plan = await planProductNormalization(snapshot({ catalog: [seed()] }));
    expect(plan.discardedCatalogIds).toEqual([]);
    expect(plan.catalogBindings).toHaveLength(1);
    expect(plan.unresolved).toContainEqual(expect.objectContaining({ reason: 'seed-catalog-audit-required' }));
  });

  test('keeps barcoded seeds and other catalogue records for review or migration', async () => {
    const plan = await planProductNormalization(snapshot({
      catalog: [seed({ ean: '1234567890123' }), seed({ id: 'seed-23' }), seed({ id: 'real-product' })]
    }), { catalogReferenceIds: [] });
    expect(plan.discardedCatalogIds).toEqual([]);
    expect(plan.catalogBindings).toHaveLength(3);
    expect(plan.unresolved).toContainEqual(expect.objectContaining({ reason: 'seed-catalog-has-barcode' }));
  });
});
