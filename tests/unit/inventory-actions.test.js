import { describe, expect, test, vi } from 'vitest';

import {
  lookupEan
} from '../../src/services/openFoodFacts.js';

import {
  createBarcodeActions
} from '../../src/features/inventory/barcodeActions.js';

import {
  createInventoryActions
} from '../../src/features/inventory/inventoryActions.js';

function setup(over = {}) {
  const scope = {
    userId: 'fictional-user',
    hid: 'fictional-household',
    epoch: 1
  };

  const data = {
    stock: [],
    categories: [
      { id: 'cat-1', name: 'Schrank 1' }
    ],
    freezerLog: []
  };

  const dependencies = {
    supabase: null,
    captureScope: vi.fn(() => scope),
    isCurrentScope: vi.fn(() => true),
    dataRef: { current: data },
    scanTarget: 'stock',
    setScanTarget: vi.fn(),
    setMessage: vi.fn(),
    scanLocationId: '',
    scanned: null,
    scanQty: '1',
    setScanned: vi.fn(),
    setScanQty: vi.fn(),
    setShowStockForm: vi.fn(),
    setStockForm: vi.fn(),
    setCatalogForm: vi.fn(),
    stockForm: {
      name: 'Fictional rice',
      locationId: 'cat-1',
      closed: '2',
      opened: '1',
      unit: 'Packungen',
      expiry: '',
      min: '1',
      ean: ''
    },
    editing: null,
    setEditing: vi.fn(),
    adjustInventory: vi.fn(),
    runInventoryWorkflow: vi.fn(),
    update: vi.fn((mutator, onSuccess) => {
      mutator(data);
      onSuccess?.();
      return true;
    }),
    logMove: vi.fn(),
    formRetry: vi.fn((kind, values) => ({
      kind,
      signature: JSON.stringify(values)
    })),
    ...over
  };

  return {
    data,
    scope,
    dependencies,
    barcode: createBarcodeActions(dependencies),
    inventory: createInventoryActions(dependencies)
  };
}

describe('ARCH-08: External product lookup', () => {
  test('prefers the German product name and preserves the existing unit mapping', async () => {
    fetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        status: 1,
        product: {
          product_name: 'Fictional product',
          product_name_de: 'Testprodukt',
          brands: 'Fictional brand',
          product_quantity: '500',
          product_quantity_unit: 'g'
        }
      })
    });

    expect(await lookupEan('1234567890123')).toEqual({
      name: 'Testprodukt',
      size: 500,
      unit: 'g'
    });

    expect(fetch).toHaveBeenCalledTimes(1);

    expect(fetch.mock.calls[0][0]).toContain(
      '/product/1234567890123.json'
    );

    fetch.mockResolvedValueOnce({
      ok: false,
      status: 404,
      json: async () => ({ status: 0 })
    });

    expect(await lookupEan('1234567890124')).toBeNull();

    fetch.mockRejectedValueOnce(
      new Error('Fictional network failure')
    );

    expect(await lookupEan('1234567890125')).toBeNull();
  });
});

describe('ARCH-08: Barcode actions', () => {
  test('recognizes existing stock without an external lookup', async () => {
    const { data, barcode, dependencies } = setup();

    data.stock.push({
      id: 'stock-1',
      name: 'Fictional rice',
      ean: '1234567890123'
    });

    await barcode.handleScan('1234567890123');

    expect(fetch).not.toHaveBeenCalled();

    expect(dependencies.setScanned).toHaveBeenCalledWith({
      ean: '1234567890123',
      name: 'Fictional rice',
      knownId: 'stock-1',
      packSize: null,
      packUnit: null
    });

    expect(dependencies.setScanQty)
      .toHaveBeenCalledWith('1');

    expect(dependencies.setShowStockForm)
      .toHaveBeenCalledWith(false);
  });

  test('opens the manual product form after a bounded external lookup without recording stock', async () => {
    vi.useFakeTimers();
    try {
      const { barcode, dependencies, data } = setup();
      fetch.mockImplementationOnce(() => new Promise(() => {}));
      const pending = barcode.handleScan('1234567890123');
      await vi.advanceTimersByTimeAsync(6000);
      await pending;
      expect(dependencies.setShowStockForm).toHaveBeenLastCalledWith(true);
      expect(dependencies.setStockForm.mock.calls.at(-1)[0]({})).toMatchObject({
        ean: '1234567890123', name: '', packSize: null, packUnit: null
      });
      expect(data.stock).toHaveLength(0);
      expect(dependencies.runInventoryWorkflow).not.toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  test('does not publish an external lookup result after a session change', async () => {
    const { barcode, dependencies } = setup();

    let resolve;

    fetch.mockImplementationOnce(() =>
      new Promise(done => {
        resolve = done;
      })
    );

    const pending = barcode.handleScan('1234567890123');

    expect(fetch).toHaveBeenCalledTimes(1);

    dependencies.isCurrentScope.mockReturnValue(false);

    resolve({
      ok: true,
      status: 200,
      json: async () => ({
        status: 1,
        product: {
          product_name: 'Stale product',
          product_quantity: 500,
          product_quantity_unit: 'g'
        }
      })
    });

    await pending;

    expect(dependencies.setScanned)
      .not.toHaveBeenCalled();

    expect(dependencies.setStockForm)
      .not.toHaveBeenCalled();

    expect(dependencies.setCatalogForm)
      .not.toHaveBeenCalled();

    expect(dependencies.setShowStockForm)
      .not.toHaveBeenCalled();

    expect(dependencies.setMessage)
      .toHaveBeenCalledTimes(1);
  });

  test('uses the atomic adjustment for an existing scanned cloud product', () => {
    const { barcode, dependencies } = setup({
      supabase: {},
      scanned: {
        knownId: 'stock-1',
        name: 'Fictional rice',
        ean: '1234567890123'
      },
      scanQty: '3'
    });

    barcode.saveScanned();

    expect(dependencies.adjustInventory)
      .toHaveBeenCalledTimes(1);

    expect(dependencies.adjustInventory)
      .toHaveBeenCalledWith(
        'stock-1',
        'closed',
        3,
        expect.any(Function)
      );

    expect(dependencies.update)
      .not.toHaveBeenCalled();

    expect(dependencies.setScanned)
      .not.toHaveBeenCalled();

    const onSuccess =
      dependencies.adjustInventory.mock.calls[0][3];

    onSuccess();

    expect(dependencies.setScanned)
      .toHaveBeenCalledWith(null);
  });
});

describe('ARCH-08: Inventory actions', () => {
  test('creates stock locally and logs the existing quantity exactly once', () => {
    const { data, inventory, dependencies } = setup();

    const event = {
      preventDefault: vi.fn()
    };

    inventory.addStock(event);

    expect(event.preventDefault)
      .toHaveBeenCalledTimes(1);

    expect(data.stock).toHaveLength(1);

    expect(data.stock[0]).toMatchObject({
      name: 'Fictional rice',
      location: 'Schrank 1',
      closed: 2,
      opened: 1,
      min: 1
    });

    expect(dependencies.logMove)
      .toHaveBeenCalledTimes(1);

    expect(dependencies.logMove)
      .toHaveBeenCalledWith(
        data,
        data.stock[0],
        'in',
        3,
        'Neues Produkt',
        'stock'
      );

    expect(dependencies.setShowStockForm)
      .toHaveBeenCalledWith(false);

    expect(dependencies.runInventoryWorkflow)
      .not.toHaveBeenCalled();
  });

  test('resolves a renamed location by ID when adding stock', () => {
    const { data, inventory } = setup();
    data.categories[0].name = 'Rice and pasta';
    inventory.addStock({ preventDefault: vi.fn() });
    expect(data.stock[0].location).toBe('Rice and pasta');
    expect(data.stock[0]).not.toHaveProperty('locationId');
  });

  test('does not redirect a stock form or new barcode to another location after deletion', () => {
    const { data, inventory, barcode, dependencies } = setup({
      supabase: {},
      scanLocationId: 'cat-1',
      scanned: { name: 'Fictional rice', ean: '1234567890123', packSize: 500, packUnit: 'g' }
    });
    data.categories = [{ id: 'cat-2', name: 'Other cupboard' }];
    expect(inventory.addStock({ preventDefault: vi.fn() })).toBe(false);
    expect(barcode.saveScanned()).toBe(false);
    expect(dependencies.runInventoryWorkflow).not.toHaveBeenCalled();
    expect(dependencies.update).not.toHaveBeenCalled();
    expect(dependencies.setMessage).toHaveBeenLastCalledWith(expect.stringContaining('Lagerort'));
  });

  test('rejects duplicate categories and deletion of categories containing stock', () => {
    const { data, inventory, dependencies } = setup();

    prompt.mockReturnValueOnce('  SCHRANK 1  ');

    inventory.addCategory();

    expect(data.categories).toHaveLength(1);

    expect(dependencies.setMessage)
      .toHaveBeenCalledWith(
        'Diesen Lagerort gibt es schon.'
      );

    expect(dependencies.update)
      .not.toHaveBeenCalled();

    data.stock.push({
      id: 'stock-1',
      name: 'Fictional rice',
      location: 'Schrank 1'
    });

    inventory.deleteCategory(data.categories[0]);

    expect(confirm).not.toHaveBeenCalled();

    expect(dependencies.update)
      .not.toHaveBeenCalled();

    expect(data.categories).toHaveLength(1);
  });
});

test('barcode progress is completed only after confirmation', () => {
  const { barcode, dependencies } = setup({ supabase: {}, onStockSaved: vi.fn(),
    scanned: { knownId: 'stock-1', name: 'Rice', ean: '1234567890123' } });
  barcode.saveScanned();
  expect(dependencies.onStockSaved).not.toHaveBeenCalled();
  dependencies.adjustInventory.mock.calls[0][3]();
  expect(dependencies.onStockSaved).toHaveBeenCalledTimes(1);
});
