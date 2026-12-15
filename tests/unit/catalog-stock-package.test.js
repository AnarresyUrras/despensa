import { describe, expect, test, vi } from 'vitest';
import { addCatalogProductToStock } from '../../src/features/inventory/catalogStockRules.js';
import { createCatalogActions } from '../../src/features/catalog/catalogActions.js';
import { applyLocalPurchase } from '../../src/features/spending/purchaseRules.js';

const product = {
  id: 'catalog-1',
  name: 'Basmati-Reis',
  ean: '4070308151748',
  packSize: 1000,
  unit: 'g',
  defaultLocation: 'Schrank 1',
  usualPrice: 3
};

function existing(overrides = {}) {
  return {
    id: 'stock-1',
    productId: product.id,
    name: product.name,
    ean: product.ean,
    location: product.defaultLocation,
    closed: 3,
    opened: 1,
    packSize: 1000,
    packUnit: 'g',
    openedRemaining: 330,
    remainingEstimated: true,
    ...overrides
  };
}

describe('RECIPE-03: catalog stock metadata', () => {
  test('creates stock with catalog identity and package metadata', () => {
    const data = { stock: [] };

    const result = addCatalogProductToStock(data, product, 2);

    expect(data.stock).toHaveLength(1);
    expect(result).toBe(data.stock[0]);

    expect(result).toMatchObject({
      productId: product.id,
      name: product.name,
      ean: product.ean,
      location: product.defaultLocation,
      closed: 2,
      opened: 0,
      packSize: 1000,
      packUnit: 'g',
      openedRemaining: null,
      remainingEstimated: false
    });
  });

  test('increments compatible stock without changing remaining quantities', () => {
    const data = { stock: [existing()] };

    addCatalogProductToStock(data, product, 2);

    expect(data.stock).toHaveLength(1);

    expect(data.stock[0]).toMatchObject({
      closed: 5,
      opened: 1,
      openedRemaining: 330,
      remainingEstimated: true
    });
  });

  test('matches a renamed product through its catalog identity', () => {
    const data = {
      stock: [existing({ name: 'Reis' })]
    };

    addCatalogProductToStock(data, product, 1);

    expect(data.stock).toHaveLength(1);
    expect(data.stock[0].closed).toBe(4);
    expect(data.stock[0].name).toBe('Reis');
  });

  test('matches a product by barcode without a catalog identity', () => {
    const data = {
      stock: [existing({ productId: undefined })]
    };

    addCatalogProductToStock(data, product, 1);

    expect(data.stock).toHaveLength(1);
    expect(data.stock[0].closed).toBe(4);
    expect(data.stock[0].productId).toBe(product.id);
  });

  test('does not combine different package sizes', () => {
    const data = {
      stock: [existing({
        packSize: 500,
        openedRemaining: 165
      })]
    };

    addCatalogProductToStock(data, product, 2);

    expect(data.stock).toHaveLength(2);
    expect(data.stock[0].closed).toBe(3);

    expect(data.stock[1]).toMatchObject({
      packSize: 1000,
      closed: 2
    });
  });

  test('does not combine different barcodes', () => {
    const data = {
      stock: [existing({
        productId: undefined,
        ean: '9999999999999'
      })]
    };

    addCatalogProductToStock(data, product, 1);

    expect(data.stock).toHaveLength(2);
    expect(data.stock[0].closed).toBe(3);
  });

  test('does not move existing products between locations', () => {
    const data = {
      stock: [existing({ location: 'Schrank 2' })]
    };

    addCatalogProductToStock(data, product, 1);

    expect(data.stock).toHaveLength(2);
    expect(data.stock[0].location).toBe('Schrank 2');
    expect(data.stock[1].location).toBe('Schrank 1');
  });

  test('normalizes compatible package units', () => {
    const data = { stock: [existing()] };

    addCatalogProductToStock(data, {
      ...product,
      packSize: 1,
      unit: 'kg'
    }, 1);

    expect(data.stock).toHaveLength(1);
    expect(data.stock[0].closed).toBe(4);
  });

  test('does not invent missing package metadata', () => {
    const data = { stock: [] };

    addCatalogProductToStock(data, {
      ...product,
      packSize: null,
      unit: null
    }, 1);

    expect(data.stock[0]).toMatchObject({
      packSize: null,
      packUnit: null
    });
  });

  test('enriches existing stock with catalog package metadata', () => {
    const original = existing({
      packSize: null,
      packUnit: null,
      openedRemaining: null,
      remainingEstimated: false,
      expiry: '2027-06-01',
      min: 2,
      notes: 'Existing notes'
    });

    const data = { stock: [original] };

    addCatalogProductToStock(data, product, 1);

    expect(data.stock).toHaveLength(1);
    expect(data.stock[0]).toBe(original);

    expect(data.stock[0]).toMatchObject({
      id: original.id,
      productId: product.id,
      closed: 4,
      opened: 1,
      packSize: 1000,
      packUnit: 'g',
      openedRemaining: null,
      remainingEstimated: false,
      expiry: '2027-06-01',
      min: 2,
      notes: 'Existing notes'
    });
  });

  test('does not merge unknown purchases into stock with known package size', () => {
    const data = { stock: [existing()] };

    addCatalogProductToStock(data, {
      ...product,
      packSize: null,
      unit: null
    }, 1);

    expect(data.stock).toHaveLength(2);
    expect(data.stock[0].closed).toBe(3);
    expect(data.stock[0].packSize).toBe(1000);
  });

  test('prefers a known compatible package over legacy stock', () => {
    const legacy = existing({
      id: 'legacy',
      packSize: null,
      packUnit: null,
      openedRemaining: null
    });

    const known = existing();

    const data = {
      stock: [legacy, known]
    };

    addCatalogProductToStock(data, product, 1);

    expect(data.stock).toHaveLength(2);
    expect(legacy.closed).toBe(3);
    expect(known.closed).toBe(4);
  });

  test('does not merge into ambiguous legacy records', () => {
    const legacy = existing({
      packSize: null,
      packUnit: null,
      openedRemaining: null
    });

    const data = {
      stock: [
        legacy,
        { ...legacy, id: 'another-stock' }
      ]
    };

    addCatalogProductToStock(data, product, 1);

    expect(data.stock).toHaveLength(3);
    expect(data.stock[0].closed).toBe(3);
    expect(data.stock[1].closed).toBe(3);
    expect(data.stock[2].closed).toBe(1);
    expect(data.stock[2].packSize).toBe(1000);
  });

  test('supports legacy products without barcode or catalog identity', () => {
    const data = {
      stock: [existing({
        productId: undefined,
        ean: '',
        packSize: null,
        packUnit: null,
        openedRemaining: null,
        remainingEstimated: false
      })]
    };

    addCatalogProductToStock(data, {
      ...product,
      ean: '',
      packSize: null,
      unit: null
    }, 1);

    expect(data.stock).toHaveLength(1);
    expect(data.stock[0].closed).toBe(4);
  });

  test.each([0, -1, 1.5, NaN, Infinity, true])(
    'rejects invalid package counts %s',
    quantity => {
      const data = { stock: [] };

      expect(() => addCatalogProductToStock(
        data, product, quantity
      )).toThrow();

      expect(data.stock).toHaveLength(0);
    }
  );

  test('preserves catalog data', () => {
    const original = structuredClone(product);

    addCatalogProductToStock({ stock: [] }, product, 1);

    expect(product).toEqual(original);
  });

  test('adds catalog stock through the existing local action', () => {
    const data = { stock: [] };
    const logMove = vi.fn();

    const actions = createCatalogActions({
      supabase: null,
      update: mutate => mutate(data),
      logMove
    });

    actions.addToStock(product);

    expect(data.stock[0]).toMatchObject({
      productId: product.id,
      packSize: 1000,
      packUnit: 'g',
      closed: 1
    });

    expect(logMove).toHaveBeenCalledTimes(1);
  });

  test('registers purchase metadata without losing expense history', () => {
    const data = {
      stock: [],
      purchases: []
    };

    const logMove = vi.fn();

    applyLocalPurchase(data, product, 'Rewe', 2, 2.5, logMove);

    expect(data.stock[0]).toMatchObject({
      productId: product.id,
      packSize: 1000,
      packUnit: 'g',
      closed: 2
    });

    expect(data.purchases).toHaveLength(1);

    expect(data.purchases[0]).toMatchObject({
      productId: product.id,
      qty: 2,
      price: 2.5,
      saving: 1
    });

    expect(logMove).toHaveBeenCalledTimes(1);
  });
});

describe('RECIPE-03: legacy catalog identity', () => {
  test('matches legacy stock when only the catalog has a barcode', () => {
    const legacy = {
      id: 'legacy',
      name: product.name,
      location: product.defaultLocation,
      closed: 2,
      opened: 1
    };

    const data = { stock: [legacy] };

    addCatalogProductToStock(data, product, 3);

    expect(data.stock).toHaveLength(1);
    expect(legacy.closed).toBe(5);
    expect(legacy.opened).toBe(1);
    expect(legacy.packSize).toBe(1000);
    expect(legacy.packUnit).toBe('g');
    expect(legacy.productId).toBe(product.id);
    expect(legacy.ean).toBe(product.ean);
    expect(legacy.openedRemaining).toBeNull();
    expect(legacy.remainingEstimated).toBe(false);
  });

  test('does not match unrelated legacy products by location alone', () => {
    const legacy = {
      id: 'legacy',
      name: 'Another product',
      location: product.defaultLocation,
      closed: 2,
      opened: 0
    };

    const data = { stock: [legacy] };

    addCatalogProductToStock(data, product, 3);

    expect(data.stock).toHaveLength(2);
    expect(legacy.closed).toBe(2);
  });
});

describe('RECIPE-03: automatic stock enrichment', () => {
  test('fills missing metadata without changing existing identity or location', () => {
    const original = existing({
      name: 'Reis',
      packSize: null,
      packUnit: null,
      openedRemaining: null
    });

    const data = { stock: [original] };

    addCatalogProductToStock(data, product, 2);

    expect(data.stock).toHaveLength(1);

    expect(original).toMatchObject({
      id: 'stock-1',
      name: 'Reis',
      location: product.defaultLocation,
      packSize: 1000,
      packUnit: 'g',
      closed: 5,
      opened: 1
    });
  });

  test('does not replace conflicting known package sizes', () => {
    const original = existing({
      packSize: 500,
      openedRemaining: 165
    });

    const data = { stock: [original] };

    addCatalogProductToStock(data, product, 1);

    expect(data.stock).toHaveLength(2);
    expect(original.packSize).toBe(500);
    expect(original.openedRemaining).toBe(165);
    expect(original.closed).toBe(3);
  });

  test('does not invent a remaining quantity for an opened package', () => {
    const original = existing({
      packSize: null,
      packUnit: null,
      opened: 2,
      openedRemaining: null,
      remainingEstimated: false
    });

    addCatalogProductToStock(
      { stock: [original] },
      product,
      1
    );

    expect(original.packSize).toBe(1000);
    expect(original.opened).toBe(2);
    expect(original.openedRemaining).toBeNull();
    expect(original.remainingEstimated).toBe(false);
  });

  test('preserves known metadata on subsequent purchases', () => {
    const original = existing();
    const data = { stock: [original] };

    addCatalogProductToStock(data, product, 1);
    addCatalogProductToStock(data, product, 2);

    expect(data.stock).toHaveLength(1);

    expect(original).toMatchObject({
      closed: 6,
      opened: 1,
      packSize: 1000,
      packUnit: 'g',
      openedRemaining: 330,
      remainingEstimated: true
    });
  });
});
