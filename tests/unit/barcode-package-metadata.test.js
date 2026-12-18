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
