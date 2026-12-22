import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createBarcodeActions } from '../../src/features/inventory/barcodeActions.js';

const lookupEan = vi.fn();

afterEach(() => {
  vi.unstubAllGlobals();
});

const EAN = '4070308151748';

function setup({
  stock = [],
  supabase = null,
  scanned = null,
  scanTarget = 'stock'
} = {}) {
  const data = {
    stock: structuredClone(stock),
    categories: [{ id: 'pantry', name: 'Vorrat' }]
  };

  const dependencies = {
    supabase,
    captureScope: () => 'household',
    isCurrentScope: () => true,
    scanTarget,
    setScanTarget: vi.fn(),
    setMessage: vi.fn(),
    dataRef: { current: data },
    scanLocationId: 'pantry',
    setScanned: vi.fn(),
    setScanQty: vi.fn(),
    setShowStockForm: vi.fn(),
    setStockForm: vi.fn(),
    setCatalogForm: vi.fn(),
    onCatalogBarcodeMatch: vi.fn(),
    scanned,
    scanQty: '2',
    adjustInventory: vi.fn(),
    runInventoryWorkflow: vi.fn(),
    update: vi.fn((mutator, callback) => {
      mutator(data);
      callback?.();
    }),
    logMove: vi.fn(),
    formRetry: vi.fn()
  };

  return {
    actions: createBarcodeActions(dependencies),
    dependencies,
    data
  };
}

beforeEach(() => {
  vi.resetAllMocks();

  vi.stubGlobal('fetch', vi.fn(async () => {
    const info = await lookupEan();

    return {
      ok: info !== null,
      status: info === null ? 404 : 200,
      json: async () => info === null
        ? { status: 0 }
        : {
            status: 1,
            product: {
              product_name_de: info.name,
              product_quantity: info.size,
              product_quantity_unit: info.unit
            }
          }
    };
  }));

  lookupEan.mockResolvedValue({
    name: 'Basmati-Reis',
    size: 1000,
    unit: 'g'
  });
});

describe('RECIPE-03: barcode package metadata', () => {
  test('preserves package metadata after scanning', async () => {
    const { actions, dependencies } = setup();

    await actions.handleScan(EAN);

    expect(dependencies.setScanned).toHaveBeenCalledWith(
      expect.objectContaining({
        ean: EAN,
        name: 'Basmati-Reis',
        knownId: null,
        packSize: 1000,
        packUnit: 'g'
      })
    );
  });

  test('preserves liquid package metadata', async () => {
    lookupEan.mockResolvedValue({
      name: 'Kokosmilch',
      size: 400,
      unit: 'ml'
    });

    const { actions, dependencies } = setup();

    await actions.handleScan(EAN);

    expect(dependencies.setScanned).toHaveBeenCalledWith(
      expect.objectContaining({
        packSize: 400,
        packUnit: 'ml'
      })
    );
  });

  test('preserves unknown package metadata', async () => {
    lookupEan.mockResolvedValue({
      name: 'Basmati-Reis',
      size: null,
      unit: null
    });

    const { actions, dependencies } = setup();

    await actions.handleScan(EAN);

    expect(dependencies.setScanned).toHaveBeenCalledWith(
      expect.objectContaining({
        packSize: null,
        packUnit: null
      })
    );
  });

  test('retains metadata when scanning a known product', async () => {
    const { actions, dependencies } = setup({
      stock: [{
        id: 'existing',
        name: 'Basmati-Reis',
        ean: EAN,
        packSize: 1000,
        packUnit: 'g'
      }]
    });

    await actions.handleScan(EAN);

    expect(lookupEan).not.toHaveBeenCalled();

    expect(dependencies.setScanned).toHaveBeenCalledWith(
      expect.objectContaining({
        knownId: 'existing',
        packSize: 1000,
        packUnit: 'g'
      })
    );
  });

  test.each([
    [1000, 'g'],
    [400, 'ml'],
    [null, null]
  ])(
    'persists package metadata locally: %s %s',
    (packSize, packUnit) => {
      const { actions, data } = setup({
        scanned: {
          ean: EAN,
          name: 'New product',
          knownId: null,
          packSize,
          packUnit
        }
      });

      actions.saveScanned();

      expect(data.stock).toHaveLength(1);

      expect(data.stock[0]).toMatchObject({
        ean: EAN,
        closed: 2,
        opened: 0,
        packSize,
        packUnit,
        openedRemaining: null,
        remainingEstimated: false
      });
    }
  );

  test('passes package metadata to the cloud workflow', () => {
    const { actions, dependencies } = setup({
      supabase: {},
      scanned: {
        ean: EAN,
        name: 'Basmati-Reis',
        knownId: null,
        packSize: 1000,
        packUnit: 'g'
      }
    });

    actions.saveScanned();

    expect(dependencies.runInventoryWorkflow).toHaveBeenCalledWith(
      'create_stock',
      {
        stock: expect.objectContaining({
          ean: EAN,
          closed: 2,
          opened: 0,
          packSize: 1000,
          packUnit: 'g',
          openedRemaining: null,
          remainingEstimated: false
        })
      },
      expect.any(Function)
    );
  });

  test('does not overwrite existing package metadata', () => {
    const { actions, data } = setup({
      stock: [{
        id: 'existing',
        name: 'Basmati-Reis',
        ean: EAN,
        closed: 3,
        opened: 1,
        packSize: 1000,
        packUnit: 'g',
        openedRemaining: 330,
        remainingEstimated: true
      }],
      scanned: {
        ean: EAN,
        name: 'Basmati-Reis',
        knownId: 'existing',
        packSize: 500,
        packUnit: 'g'
      }
    });

    actions.saveScanned();

    expect(data.stock[0]).toMatchObject({
      closed: 5,
      opened: 1,
      packSize: 1000,
      packUnit: 'g',
      openedRemaining: 330,
      remainingEstimated: true
    });
  });

  test('increments existing cloud stock without recreating it', () => {
    const { actions, dependencies } = setup({
      supabase: {},
      scanned: {
        ean: EAN,
        name: 'Basmati-Reis',
        knownId: 'existing',
        packSize: 1000,
        packUnit: 'g'
      }
    });

    actions.saveScanned();

    expect(dependencies.adjustInventory).toHaveBeenCalledWith(
      'existing',
      'closed',
      2,
      expect.any(Function)
    );

    expect(dependencies.runInventoryWorkflow).not.toHaveBeenCalled();
  });

  test('opens the manual form when the product is unknown', async () => {
    lookupEan.mockResolvedValue(null);

    const { actions, dependencies } = setup();

    await actions.handleScan(EAN);

    expect(dependencies.setScanned).toHaveBeenCalledWith(null);
    expect(dependencies.setShowStockForm).toHaveBeenCalledWith(true);
  });

  test('preserves catalog scanning behavior', async () => {
    const { actions, dependencies } = setup({
      scanTarget: 'catalog'
    });

    await actions.handleScan(EAN);

    const updateForm =
      dependencies.setCatalogForm.mock.calls[0][0];

    expect(updateForm({})).toMatchObject({
      name: 'Basmati-Reis',
      size: '1000',
      unit: 'g',
      ean: EAN
    });
  });
});

describe('RECIPE-03: scanned package corrections', () => {
  test.each([
    ['500', 'g', 500, 'g'],
    ['400', 'ml', 400, 'ml'],
    ['6', 'Stk', 6, 'Stk'],
    ['', '', null, null]
  ])(
    'persists corrected package metadata %s %s',
    (packSize, packUnit, expectedSize, expectedUnit) => {
      const { actions, data } = setup({
        scanned: {
          ean: EAN,
          name: 'Testprodukt',
          knownId: null,
          packSize,
          packUnit
        }
      });

      actions.saveScanned();

      expect(data.stock[0]).toMatchObject({
        packSize: expectedSize,
        packUnit: expectedUnit
      });
    }
  );

  test.each([
    ['-500', 'g'],
    ['0', 'g'],
    ['500', ''],
    ['', 'ml'],
    ['1.5', 'Stk']
  ])(
    'rejects invalid corrected metadata %s %s',
    (packSize, packUnit) => {
      const { actions, dependencies, data } = setup({
        scanned: {
          ean: EAN,
          name: 'Testprodukt',
          knownId: null,
          packSize,
          packUnit
        }
      });

      actions.saveScanned();

      expect(data.stock).toHaveLength(0);
      expect(dependencies.update).not.toHaveBeenCalled();
      expect(dependencies.setScanned).not.toHaveBeenCalled();
      expect(dependencies.setMessage).toHaveBeenCalled();
    }
  );

  test('rejects invalid metadata before a cloud write', () => {
    const { actions, dependencies } = setup({
      supabase: {},
      scanned: {
        ean: EAN,
        name: 'Testprodukt',
        knownId: null,
        packSize: '500',
        packUnit: ''
      }
    });

    actions.saveScanned();

    expect(dependencies.runInventoryWorkflow)
      .not.toHaveBeenCalled();

    expect(dependencies.setScanned)
      .not.toHaveBeenCalled();
  });
});

describe('v2 barcode stock registration', () => {
  const first = 'loc-b5c7a598-6fe5-88ec-8f08-b3f004c578be';
  const second = 'loc-427dc435-24ee-8a6c-af78-79ebf3fa0653';
  const freezer = 'loc-87124b87-8b96-8ae9-87aa-d00b311b61f3';
  const product = { id: 'product-5c0d317a-bef2-4c7b-80f7-2e6efb959229', name: 'Hafer',
    ean: EAN, stockUnit: 'bags', packSize: 400, packUnit: 'g' };
  const placement = { id: 'stock-first', productId: product.id, locationId: first, closed: 5, opened: 1,
    min: 1, openedRemaining: 150, remainingEstimated: true, expiry: '', notes: 'Keep' };
  const scanned = { normalized: true, ean: EAN, name: product.name, productId: product.id, knownId: null,
    packSize: 400, packUnit: 'g' };
  const make = ({ review = scanned, place = first, stock = [placement], products = [product], qty = '2' } = {}) => {
    const { dependencies } = setup({ supabase: {}, scanned: review });
    dependencies.dataRef.current = { storageVersion: 2, stock, products,
      locations: [{ id: first, type: 'cabinet', customName: null },
        { id: second, type: 'custom', customName: 'Cellar' },
        { id: freezer, type: 'custom', customName: 'Gefrierschrank' }] };
    dependencies.scanLocationId = place;
    dependencies.scanQty = qty;
    dependencies.onStockSaved = vi.fn();
    return { ...dependencies, actions: createBarcodeActions(dependencies) };
  };

  test('finds the catalog product even when it has no stock, without an external lookup', async () => {
    const state = make({ stock: [] });
    await state.actions.handleScan(EAN);
    expect(lookupEan).not.toHaveBeenCalled();
    expect(state.setScanned).toHaveBeenCalledWith(expect.objectContaining({ normalized: true, productId: product.id }));
  });

  test('increments only the selected placement using a concurrency-checked stock observation', () => {
    const state = make({ stock: [placement, { ...placement, id: 'stock-second', locationId: second }] });
    state.actions.saveScanned();
    expect(state.runInventoryWorkflow).toHaveBeenCalledWith('edit_normalized_stock', expect.objectContaining({
      stockId: placement.id, mode: 'edit',
      expected: expect.objectContaining({ closed: 5, locationId: first, productId: product.id }),
      changes: { name: product.name, closed: 7, opened: 1, openedRemaining: 150, remainingEstimated: true, min: 1, expiry: '', notes: 'Keep' }
    }), expect.any(Function));
    expect(state.adjustInventory).not.toHaveBeenCalled();
  });

  test('places the same product at a new destination without changing other stock', () => {
    const state = make({ place: second });
    state.actions.saveScanned();
    expect(state.runInventoryWorkflow).toHaveBeenCalledWith('create_existing_normalized_stock', expect.objectContaining({
      productId: product.id, locationId: second, closed: 2, packSize: 400, stockUnit: 'bags'
    }), expect.any(Function));
  });

  test('uses the normalized creation workflow for a new barcode and preserves reviewed packaging', () => {
    const state = make({ products: [], stock: [], review: { ...scanned, productId: null, packSize: '6', packUnit: 'Stk' } });
    state.actions.saveScanned();
    expect(state.runInventoryWorkflow).toHaveBeenCalledWith('create_normalized_manual_stock', expect.objectContaining({
      ean: EAN, locationId: first, closed: 2, packSize: 6, packUnit: 'pieces'
    }), expect.any(Function));
    expect(state.onStockSaved).not.toHaveBeenCalled();
    state.runInventoryWorkflow.mock.calls[0][2]();
    expect(state.onStockSaved).toHaveBeenCalledTimes(1);
  });

  test('offers manual entry with the barcode and a valid normalized location when lookup fails', async () => {
    lookupEan.mockResolvedValue(null);
    const state = make({ products: [], stock: [] });
    await state.actions.handleScan(EAN);
    expect(state.setShowStockForm).toHaveBeenCalledWith(true);
    const [reset] = state.setStockForm.mock.calls[0];
    expect(reset({ closed: '9' })).toMatchObject({ ean: EAN, locationId: first, closed: '1' });
  });

  test.each([
    { place: freezer }, { place: 'stale-location' }, { qty: '1.8' }, { qty: '0' },
    { products: [] }, { products: [{ ...product, stockUnit: null }] },
    { stock: [placement, { ...placement, id: 'duplicate-placement' }] },
    { review: { ...scanned, normalized: false } }
  ])('does not silently write with an invalid destination, amount, or changed identity: %o', options => {
    const state = make(options);
    expect(state.actions.saveScanned()).toBe(false);
    expect(state.runInventoryWorkflow).not.toHaveBeenCalled();
    expect(state.update).not.toHaveBeenCalled();
    expect(state.setScanned).not.toHaveBeenCalled();
  });
});

describe('normalized catalog barcode handling', () => {
  const pantry = 'loc-b5c7a598-6fe5-88ec-8f08-b3f004c578be';
  const freezer = 'loc-427dc435-24ee-8a6c-af78-79ebf3fa0653';
  const known = { id: 'existing-product', name: 'Vorhandenes Produkt', ean: EAN };
  function catalog(products = []) {
    const result = setup({ supabase: {}, scanTarget: 'catalog' });
    Object.assign(result.data, { storageVersion: 2, products,
      locations: [{ id: freezer, customName: 'Gefrierschrank' }, { id: pantry, customName: null }] });
    delete result.data.categories;
    return result;
  }

  test('uses the normalized pantry options and does not accidentally select a freezer', async () => {
    const { actions, dependencies } = catalog();
    await actions.handleScan(EAN);
    const applyDraft = dependencies.setCatalogForm.mock.calls[0][0];
    expect(applyDraft({ defaultLocationId: '', usual: '2' })).toMatchObject({
      name: 'Basmati-Reis', defaultLocationId: pantry, ean: EAN, size: '1000', unit: 'g', usual: '2'
    });
    expect(dependencies.runInventoryWorkflow).not.toHaveBeenCalled();
  });

  test('reveals an existing product without overwriting the draft or sending its barcode to the lookup service', async () => {
    const { actions, dependencies } = catalog([known]);
    await actions.handleScan(EAN);
    expect(lookupEan).not.toHaveBeenCalled();
    expect(dependencies.onCatalogBarcodeMatch).toHaveBeenCalledWith(known);
    expect(dependencies.setCatalogForm).not.toHaveBeenCalled();
  });

  test('rechecks the catalog if another member creates that barcode while the lookup is in flight', async () => {
    const { actions, dependencies, data } = catalog();
    lookupEan.mockImplementationOnce(async () => {
      data.products = [known];
      return null;
    });
    await actions.handleScan(EAN);
    expect(dependencies.onCatalogBarcodeMatch).toHaveBeenCalledWith(known);
    expect(dependencies.setCatalogForm).not.toHaveBeenCalled();
  });
});
