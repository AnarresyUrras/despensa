import { describe, expect, test, vi } from 'vitest';
import { createInventoryActions } from '../../src/features/inventory/inventoryActions.js';

const original = {
  id: 'stock-1',
  name: 'Testprodukt',
  location: 'Vorrat',
  closed: 3,
  opened: 1,
  unit: 'Packungen',
  expiry: '',
  min: 0,
  notes: '',
  packSize: 500,
  packUnit: 'g',
  openedRemaining: 165,
  remainingEstimated: true
};

const form = {
  ...original,
  locationId: 'pantry',
  packSize: '500',
  remainingPercent: '33'
};

function setup({
  stockForm = form,
  stock = [],
  supabase = null,
  editing = null
} = {}) {
  const data = {
    stock: structuredClone(stock), categories: [{ id: 'pantry', name: 'Vorrat' }]
  };

  const dependencies = {
    supabase,
    dataRef: { current: data },
    stockForm,
    setStockForm: vi.fn(),
    setShowStockForm: vi.fn(),
    setScanned: vi.fn(),
    setMessage: vi.fn(),
    editing,
    setEditing: vi.fn(),
    runInventoryWorkflow: vi.fn(),
    adjustInventory: vi.fn(),
    update: vi.fn((mutate, callback) => {
      mutate(data);
      callback?.();
    }),
    logMove: vi.fn(),
    formRetry: vi.fn()
  };

  return {
    actions: createInventoryActions(dependencies),
    dependencies,
    data
  };
}

function submit(actions) {
  actions.addStock({ preventDefault() {} });
}

describe('RECIPE-03: stock package actions', () => {
  test('persists package metadata on manual creation', () => {
    const { actions, data } = setup();

    submit(actions);

    expect(data.stock[0]).toMatchObject({
      packSize: 500,
      packUnit: 'g',
      openedRemaining: 165,
      remainingEstimated: true
    });
  });

  test('passes package metadata to the cloud workflow', () => {
    const { actions, dependencies } = setup({
      supabase: {}
    });

    submit(actions);

    expect(dependencies.runInventoryWorkflow).toHaveBeenCalledWith(
      'create_stock',
      {
        stock: expect.objectContaining({
          packSize: 500,
          packUnit: 'g',
          openedRemaining: 165,
          remainingEstimated: true
        })
      },
      expect.any(Function)
    );
  });

  test('clears metadata after successful creation', () => {
    const { actions, dependencies } = setup();

    submit(actions);

    expect(dependencies.setStockForm).toHaveBeenCalledWith(
      expect.objectContaining({
        packSize: '',
        packUnit: '',
        remainingPercent: ''
      })
    );
  });

  test('rejects invalid package sizes without writing', () => {
    const { actions, dependencies, data } = setup({
      stockForm: {
        ...form,
        packSize: '-500'
      }
    });

    submit(actions);

    expect(data.stock).toHaveLength(0);
    expect(dependencies.update).not.toHaveBeenCalled();
    expect(dependencies.setMessage).toHaveBeenCalled();
    expect(dependencies.setShowStockForm).not.toHaveBeenCalled();
  });

  test('rejects invalid percentages without cloud writes', () => {
    const { actions, dependencies } = setup({
      stockForm: {
        ...form,
        remainingPercent: '120'
      },
      supabase: {}
    });

    submit(actions);

    expect(dependencies.runInventoryWorkflow)
      .not.toHaveBeenCalled();
  });

  test('updates remaining quantities during local editing', () => {
    const { actions, data } = setup({
      stock: [original]
    });

    actions.saveStock(original.id, {
      ...form,
      remainingPercent: '50'
    });

    expect(data.stock[0]).toMatchObject({
      packSize: 500,
      openedRemaining: 250,
      remainingEstimated: true
    });
  });

  test('clears remaining quantity when opened count becomes zero', () => {
    const { actions, data } = setup({
      stock: [original]
    });

    actions.saveStock(original.id, {
      ...form,
      opened: '0'
    });

    expect(data.stock[0]).toMatchObject({
      opened: 0,
      openedRemaining: null,
      remainingEstimated: false
    });
  });

  test('preserves metadata during legacy edits', () => {
    const { actions, data } = setup({
      stock: [original]
    });

    const {
      packSize: _size,
      packUnit: _unit,
      openedRemaining: _remaining,
      remainingEstimated: _estimated,
      ...legacy
    } = original;

    actions.saveStock(original.id, {
      ...legacy,
      locationId: 'pantry',
      notes: 'Updated'
    });

    expect(data.stock[0]).toMatchObject({
      packSize: 500,
      packUnit: 'g',
      openedRemaining: 165,
      notes: 'Updated'
    });
  });

  test('sends remaining quantity changes to the cloud', () => {
    const { actions, dependencies } = setup({
      supabase: {},
      editing: { original }
    });

    actions.saveStock(original.id, {
      ...form,
      remainingPercent: '50'
    });

    expect(dependencies.runInventoryWorkflow).toHaveBeenCalledWith(
      'edit_inventory_item',
      expect.objectContaining({
        changes: expect.objectContaining({
          openedRemaining: 250
        }),
        expected: expect.objectContaining({
          openedRemaining: 165
        })
      }),
      expect.any(Function)
    );
  });

  test('does not save invalid edits', () => {
    const { actions, dependencies, data } = setup({
      stock: [original]
    });

    actions.saveStock(original.id, {
      ...form,
      remainingPercent: '-10'
    });

    expect(dependencies.update).not.toHaveBeenCalled();
    expect(dependencies.setEditing).not.toHaveBeenCalled();
    expect(data.stock[0]).toEqual(original);
  });
});
