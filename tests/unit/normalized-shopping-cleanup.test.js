import { describe, expect, it, vi } from 'vitest';
import { clearableShoppingBatch, isNormalizedShoppingCleanup } from '../../src/domain/normalizedShoppingCleanup.js';
import { createShoppingActions } from '../../src/features/shopping/shoppingActions.js';

const manual = { id: 'plain', name: 'Fictional tea', qty: 1, done: true };
const recipe = { id: 'physical-manual:["zwiebeln, mittelgroß","Stk"]',
  name: 'Zwiebeln, mittelgroß', qty: 2, done: true, unit: 'Stk' };
const pending = { id: 'pending', name: 'Fictional pasta', qty: 1, done: false };
const bought = { id: 'bought:legacy:x', name: 'Fictional bread', qty: 1, done: true };
const mixed = [manual, recipe, pending, bought, { ...manual, id: 'auto:x', auto: true }];

describe('v2 completed shopping cleanup', () => {
  it('only includes explicitly completed unlinked rows; never invalid or duplicated entries', () => {
    expect(clearableShoppingBatch(mixed)).toEqual([manual, recipe]);
    expect(isNormalizedShoppingCleanup({ items: [manual, recipe] })).toBe(true);
    for (const invalid of [pending, bought, { ...manual, id: 'restock:x' }, { ...manual, stockId: 'target' },
      { ...manual, productId: 'target' }, { ...manual, checked: true }, { ...recipe, unit: 'g' }]) {
      expect(isNormalizedShoppingCleanup({ items: [manual, invalid] })).toBe(false);
    }
    expect(isNormalizedShoppingCleanup({ items: [] })).toBe(false);
    expect(isNormalizedShoppingCleanup({ items: [manual, manual] })).toBe(false);
    expect(isNormalizedShoppingCleanup({ items: [manual], surprise: true })).toBe(false);
    const large = Array.from({ length: 501 }, (_, i) => ({ ...manual, id: 'manual:' + i }));
    expect(clearableShoppingBatch(large)).toHaveLength(500);
    expect(isNormalizedShoppingCleanup({ items: large })).toBe(false);
  });

  it('confirms the exact batch and sends an outbox operation, not a local deletion', () => {
    const dataRef = { current: { storageVersion: 2, shopping: mixed } };
    const update = vi.fn(), runInventoryWorkflow = vi.fn(), setMessage = vi.fn();
    const actions = createShoppingActions({ supabase: {}, dataRef, update, runInventoryWorkflow, setMessage,
      t: (key, vars) => key + ':' + vars.count });
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal('confirm', confirm);
    try {
      expect(actions.clearDone()).toBe(false);
      expect(runInventoryWorkflow).not.toHaveBeenCalled();
      actions.clearDone();
      expect(confirm).toHaveBeenLastCalledWith('shopping.cleanup.confirm:2');
      expect(runInventoryWorkflow).toHaveBeenCalledExactlyOnceWith(
        'clear_normalized_completed_shopping_items', { items: [manual, recipe] }, expect.any(Function)
      );
      expect(setMessage).not.toHaveBeenCalled();
      runInventoryWorkflow.mock.calls[0][2]();
      expect(setMessage).toHaveBeenCalledWith('shopping.cleanup.saved:2');
      expect(update).not.toHaveBeenCalled();
      expect(dataRef.current.shopping).toHaveLength(5);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does nothing if only protected entries remain and retains the legacy route for v1', () => {
    const dataRef = { current: { storageVersion: 2, shopping: [pending, bought] } };
    const update = vi.fn(), runInventoryWorkflow = vi.fn();
    const actions = createShoppingActions({ supabase: {}, dataRef, update, runInventoryWorkflow });
    expect(actions.clearDone()).toBe(false);
    expect(update).not.toHaveBeenCalled();
    expect(runInventoryWorkflow).not.toHaveBeenCalled();
    dataRef.current.storageVersion = 1;
    actions.clearDone();
    expect(update).toHaveBeenCalledOnce();
  });
});
