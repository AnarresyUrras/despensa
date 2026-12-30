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
  vi.useRealTimers();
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


describe('BETA-07: bounded, minimal barcode lookup', () => {
  test.each(['https://example.test/private-token', 'ABCD12345678', ' ', '123456789012345', null])(
    'does not transmit a non-product barcode (%s)', async value => {
      mockProduct({ product_name: 'Unexpected' });
      expect(await lookupEan(value)).toBeNull();
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  test('requests only numeric product details, without credentials or referrer and without a persistent fetch cache', async () => {
    mockProduct({ product_name: 'Testprodukt' });
    expect(await lookupEan(' 0123456789012 ')).toMatchObject({ name: 'Testprodukt' });
    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe('https://world.openfoodfacts.org/api/v2/product/0123456789012.json?fields=product_name,product_name_de,product_quantity,product_quantity_unit');
    expect(options).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error' });
    expect(options.signal.aborted).toBe(false);
    expect(fetch).toHaveBeenCalledOnce();
  });

  test.each([429, 503])('does not retry HTTP %s or make up product data', async status => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status }));
    expect(await lookupEan('1234567890123')).toBeNull();
    expect(fetch).toHaveBeenCalledOnce();
  });

  test('settles an unanswered lookup by six seconds and aborts the request', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})));
    const result = lookupEan('1234567890123');
    await vi.advanceTimersByTimeAsync(6000);
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    expect(await result).toBeNull();
    expect(fetch).toHaveBeenCalledOnce();
  });

  test('bounds response-body parsing too and leaves no deadline timer on success', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => new Promise(() => {}) }));
    const result = lookupEan('1234567890123');
    await vi.advanceTimersByTimeAsync(6000);
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    expect(await result).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    mockProduct({ product_name: 'Testprodukt' });
    expect(await lookupEan('1234567890123')).toMatchObject({ name: 'Testprodukt' });
    expect(vi.getTimerCount()).toBe(0);
  });
});
