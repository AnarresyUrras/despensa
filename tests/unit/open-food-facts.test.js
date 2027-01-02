import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createFoodFactsLookup } from '../../src/services/openFoodFacts.js';

let lookupEan;
beforeEach(() => { lookupEan = createFoodFactsLookup({ online: () => true }); });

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
  vi.useRealTimers();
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

describe('Bounded and minimal Open Food Facts suggestions (#326)', () => {
  const knownProduct = () => ({
    ok: true, status: 200, json: async () => ({
      status: 1, product: { product_name: 'Synthetic product', product_quantity: 500, product_quantity_unit: 'g' }
    })
  });

  test('requests only numeric barcode and used fields, without credentials or referrer', async () => {
    const fetchProduct = vi.fn().mockResolvedValue(knownProduct());
    const lookup = createFoodFactsLookup({ fetchProduct, online: () => true });
    expect(await lookup('0123456789012')).toEqual({ name: 'Synthetic product', size: 500, unit: 'g' });
    expect(fetchProduct).toHaveBeenCalledTimes(1);
    const [url, options] = fetchProduct.mock.calls[0];
    expect(url).toBe('https://world.openfoodfacts.org/api/v2/product/0123456789012.json?fields=product_name,product_name_de,product_quantity,product_quantity_unit');
    expect(options).toMatchObject({ method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error' });
    expect(options).not.toHaveProperty('body');
    expect(options).not.toHaveProperty('headers');
    expect(options.signal.aborted).toBe(false);
  });

  test('invalid input and offline mode never make a network request', async () => {
    const fetchProduct = vi.fn();
    const lookup = createFoodFactsLookup({ fetchProduct, online: () => true });
    for (const code of ['', 'https://example.test', '1234567', '123456789012345', 12345678, '1234/5678', ' 12345678 ']) {
      expect(await lookup(code)).toBeNull();
    }
    const offline = createFoodFactsLookup({ fetchProduct, online: () => false });
    expect(await offline('0123456789012')).toBeNull();
    expect(fetchProduct).not.toHaveBeenCalled();
  });

  test.each(['request', 'body'])('aborts and returns null on deadline during %s', async stage => {
    vi.useFakeTimers();
    const never = new Promise(() => {});
    const fetchProduct = vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => never });
    if (stage === 'request') fetchProduct.mockReturnValue(never);
    const lookup = createFoodFactsLookup({ fetchProduct, timeoutMs: 100, online: () => true });
    const pending = lookup('0123456789012');
    const signal = fetchProduct.mock.calls[0][1].signal;
    expect(signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(await pending).toBeNull();
    expect(signal.aborted).toBe(true);
    expect(fetchProduct).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('coalesces concurrent identical queries but does not cache completed results', async () => {
    const fetchProduct = vi.fn().mockResolvedValue(knownProduct());
    const lookup = createFoodFactsLookup({ fetchProduct, online: () => true });
    const results = await Promise.all([lookup('0123456789012'), lookup('0123456789012')]);
    expect(results[0]).toEqual(results[1]);
    expect(fetchProduct).toHaveBeenCalledTimes(1);
    await lookup('0123456789012');
    expect(fetchProduct).toHaveBeenCalledTimes(2);
  });

  test('limits new requests per rolling minute without queuing background traffic', async () => {
    let now = 1000;
    const fetchProduct = vi.fn().mockResolvedValue(knownProduct());
    const lookup = createFoodFactsLookup({ fetchProduct, now: () => now, online: () => true });
    for (let i = 0; i < 12; i++) expect(await lookup(String(i).padStart(13, '0'))).not.toBeNull();
    expect(await lookup('0123456789012')).toBeNull();
    now += 59999;
    expect(await lookup('0123456789012')).toBeNull();
    expect(fetchProduct).toHaveBeenCalledTimes(12);
    now++;
    expect(await lookup('0123456789012')).not.toBeNull();
    expect(fetchProduct).toHaveBeenCalledTimes(13);
  });

  test.each([429, 503])('respects %s without background retry or invented metadata', async status => {
    let now = 1000;
    const fetchProduct = vi.fn()
      .mockResolvedValueOnce({ ok: false, status, headers: new Headers({ 'Retry-After': '120' }) })
      .mockResolvedValue(knownProduct());
    const lookup = createFoodFactsLookup({ fetchProduct, now: () => now, online: () => true });
    expect(await lookup('0123456789012')).toBeNull();
    now += 119999;
    expect(await lookup('1123456789012')).toBeNull();
    expect(fetchProduct).toHaveBeenCalledTimes(1);
    now++;
    expect(await lookup('1123456789012')).not.toBeNull();
    expect(fetchProduct).toHaveBeenCalledTimes(2);
  });

  test('malformed provider payload falls back without metadata', async () => {
    const fetchProduct = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ status: 1, product: { product_name_de: [], product_name: {} } }) });
    const lookup = createFoodFactsLookup({ fetchProduct, online: () => true });
    expect(await lookup('0123456789012')).toBeNull();
  });
});
