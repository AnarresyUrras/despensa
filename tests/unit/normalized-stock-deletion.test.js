import { afterEach, describe, expect, test, vi } from 'vitest';
import { createInventoryActions } from '../../src/features/inventory/inventoryActions.js';
import { fromNormalizedRows, selectResolvedStock } from '../../src/domain/normalizedHousehold.js';
import { isNormalizedStockDeletion, observeNormalizedStock } from '../../src/domain/normalizedStockEdit.js';

const locationId = 'loc-10000000-0000-4000-8000-000000000001';
const productId = 'product-10000000-0000-4000-8000-000000000002';
const stock = { id: 'existing-stock', locationId, productId, closed: 2, opened: 1, min: 0, openedRemaining: null };
const product = { id: productId, name: 'Fictional beans', ean: '', categoryId: null, defaultLocationId: locationId,
  packSize: null, packUnit: null, stockUnit: 'cans' };
const location = { id: locationId, type: 'custom', customName: 'Dry shelf' };
const choice = { ...stock, name: product.name, location: location.customName };

function harness(data = {}) {
  const update = vi.fn();
  const run = vi.fn(() => Promise.resolve(true));
  const setMessage = vi.fn();
  const current = { storageVersion: 2, locations: [location], products: [product], stock: [stock], shopping: [], ...data };
  const actions = createInventoryActions({ supabase: {}, update, runInventoryWorkflow: run, setMessage, dataRef: { current } });
  return { actions, update, run, setMessage, current };
}
afterEach(() => vi.unstubAllGlobals());

describe('v2 stock placement deletion', () => {
  test('cancel does not write; confirm sends exactly the selected stock and its observed state', async () => {
    const { actions, run, update, current } = harness();
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal('confirm', confirm);
    expect(actions.deleteStock(choice)).toBe(false);
    expect(run).not.toHaveBeenCalled();
    await expect(actions.deleteStock(choice)).resolves.toBe(true);
    expect(run).toHaveBeenCalledExactlyOnceWith('delete_normalized_stock',
      { stockId: stock.id, expected: observeNormalizedStock(current, stock) }, expect.any(Function));
    expect(confirm).toHaveBeenLastCalledWith('„Fictional beans“ aus „Dry shelf“ entfernen? Der Produktstamm bleibt erhalten.');
    expect(update).not.toHaveBeenCalled();
  });

  test('rejects stale quantity, location and freezer box before confirming', () => {
    const { actions, run } = harness();
    const confirm = vi.fn();
    vi.stubGlobal('confirm', confirm);
    for (const x of [{ ...choice, closed: 3 }, { ...choice, locationId: 'stale' }, { ...choice, freezerBoxId: 'old-box' }]) {
      expect(actions.deleteStock(x)).toBe(false);
    }
    expect(confirm).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  test('does not contact the server when a live shopping link or known rule protects this placement', () => {
    const linked = harness({ shopping: [{ stockId: stock.id, done: false }] });
    const ruled = harness();
    const confirm = vi.fn();
    vi.stubGlobal('confirm', confirm);
    expect(linked.actions.deleteStock(choice)).toBe(false);
    expect(ruled.actions.deleteStock(choice, true)).toBe(false);
    expect(confirm).not.toHaveBeenCalled();
    expect(linked.run).not.toHaveBeenCalled();
    expect(ruled.run).not.toHaveBeenCalled();
  });

  test('completed shopping history does not prevent deletion; legacy uses the original RPC', async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    const normalized = harness({ shopping: [{ stockId: stock.id, done: true }] });
    await expect(normalized.actions.deleteStock(choice)).resolves.toBe(true);
    expect(normalized.run).toHaveBeenCalledWith('delete_normalized_stock', expect.anything(), expect.any(Function));
    const legacy = harness({ storageVersion: 1 });
    await legacy.actions.deleteStock(choice);
    expect(legacy.run).toHaveBeenCalledWith('delete_inventory_item', expect.anything());
  });

  test('a removed stock row leaves its explicit recipe product reference resolvable', () => {
    const meal = { id: 'meal-1', name: 'Fixture recipe', ingredients: [{ name: 'Beans', stockId: stock.id, productId }] };
    const rows = [
      { id: location.id, kind: 'location', data: location },
      { id: product.id, kind: 'product', data: product },
      { id: meal.id, kind: 'meal', data: meal },
      { id: 'remaining-placement', kind: 'stock', data: { ...stock, id: 'remaining-placement' } }
    ];
    const data = fromNormalizedRows(rows, 'fictional-household');
    expect(data.freezerMeals[0].ingredients).toEqual(meal.ingredients);
    expect(selectResolvedStock(data)).toMatchObject([{ id: 'remaining-placement', productId, name: 'Fictional beans' }]);
    expect(isNormalizedStockDeletion({ stockId: stock.id, expected: observeNormalizedStock(data, stock) })).toBe(true);
    expect(isNormalizedStockDeletion({ stockId: stock.id, expected: { ...observeNormalizedStock(data, stock), closed: -1 } })).toBe(false);
  });
});
