import { afterEach, describe, expect, test, vi } from 'vitest';
import { lookupEan } from '../../src/services/openFoodFacts.js';

function mockProduct(product) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({
      status: 1,
      product
    })
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('RECIPE-03: Open Food Facts package metadata', () => {
  test('returns the product name and package size in grams', async () => {
    mockProduct({
      product_name_de: 'Basmati-Reis',
      brands: 'Example',
      product_quantity: 1000,
      product_quantity_unit: 'g'
    });

    expect(await lookupEan('1234567890123')).toEqual({
      name: 'Basmati-Reis',
      size: 1000,
      unit: 'g'
    });
  });

  test('returns liquid package sizes', async () => {
    mockProduct({
      product_name_de: 'Kokosmilch',
      product_quantity: 400,
      product_quantity_unit: 'ml'
    });

    expect(await lookupEan('1234567890123')).toEqual({
      name: 'Kokosmilch',
      size: 400,
      unit: 'ml'
    });
  });

  test('normalizes kilograms to grams', async () => {
    mockProduct({
      product_name: 'Reis',
      product_quantity: 1,
      product_quantity_unit: 'kg'
    });

    expect(await lookupEan('1234567890123')).toEqual({
      name: 'Reis',
      size: 1000,
      unit: 'g'
    });
  });

  test('normalizes liters to milliliters', async () => {
    mockProduct({
      product_name: 'Milch',
      product_quantity: 1.5,
      product_quantity_unit: 'l'
    });

    expect(await lookupEan('1234567890123')).toEqual({
      name: 'Milch',
      size: 1500,
      unit: 'ml'
    });
  });

  test('supports explicitly identified piece counts', async () => {
    mockProduct({
      product_name: 'Eier',
      product_quantity: 6,
      product_quantity_unit: 'pcs'
    });

    expect(await lookupEan('1234567890123')).toEqual({
      name: 'Eier',
      size: 6,
      unit: 'Stk'
    });
  });

  test('preserves the full package quantity', async () => {
    mockProduct({
      product_name: 'Weiße Riesenbohnen',
      quantity: '400 g (Abtropfgewicht: 240 g)',
      product_quantity: 400,
      product_quantity_unit: 'g'
    });

    expect(await lookupEan('1234567890123')).toEqual({
      name: 'Weiße Riesenbohnen',
      size: 400,
      unit: 'g'
    });
  });

  test.each([
    [null, null],
    [undefined, undefined],
    [0, 'g'],
    [-500, 'g'],
    [500, 'unknown'],
    [500, null],
    [500, 'EL'],
    [1.5, 'pcs'],
    [true, 'g'],
    [Infinity, 'g']
  ])(
    'preserves unknown package metadata for %s %s',
    async (quantity, unit) => {
      mockProduct({
        product_name: 'Testprodukt',
        product_quantity: quantity,
        product_quantity_unit: unit
      });

      expect(await lookupEan('1234567890123')).toEqual({
        name: 'Testprodukt',
        size: null,
        unit: null
      });
    }
  );

  test('does not interpret one unspecified item as package weight', async () => {
    mockProduct({
      product_name: 'Thunfisch',
      quantity: '1pcs'
    });

    expect(await lookupEan('1234567890123')).toEqual({
      name: 'Thunfisch',
      size: null,
      unit: null
    });
  });

  test('returns null for an unknown barcode', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({ status: 0 })
    }));

    expect(await lookupEan('1234567890123')).toBeNull();
  });

  test('handles rate limiting without inventing metadata', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => ({})
    }));

    expect(await lookupEan('1234567890123')).toBeNull();
  });

  test('handles network failures', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(
      new Error('Network unavailable')
    ));

    expect(await lookupEan('1234567890123')).toBeNull();
  });
});
