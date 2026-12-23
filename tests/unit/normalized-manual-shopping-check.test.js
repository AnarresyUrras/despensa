import { describe, expect, it, vi } from 'vitest';
import { isManualShoppingCheckable, isManualShoppingCheck } from '../../src/domain/normalizedManualShoppingCheck.js';
import { createShoppingActions } from '../../src/features/shopping/shoppingActions.js';

const row = { id: 'manual-shopping:item', name: 'Café y té', qty: 2, done: false };
const setup = (item = row, normalized = true) => {
  const update = vi.fn(), runInventoryWorkflow = vi.fn(), setMessage = vi.fn();
  const data = {
    storageVersion: normalized ? 2 : 1, shopping: [item],
    stock: [], freezerMeals: [], cooks: []
  };
  return {
    actions: createShoppingActions({ supabase: {}, dataRef: { current: data }, update, runInventoryWorkflow,
      setMessage, formRetry: vi.fn() }), update, runInventoryWorkflow, setMessage, data
  };
};

describe('checking a manual v2 shopping row', () => {
  it.each([false, true])('sends an exact expected snapshot and sets checked to %s only on the server', checked => {
    const item = { ...row, done: !checked };
    const s = setup(item);
    s.actions.toggleShopping(item.id);
    expect(s.runInventoryWorkflow).toHaveBeenCalledWith(
      'set_normalized_manual_shopping_checked', { id: item.id, expected: item, checked }
    );
    expect(s.update).not.toHaveBeenCalled();
    expect(item.done).toBe(!checked);
  });

  it('accepts a legacy manual item with unit and note, and rejects a different identity or a no-op', () => {
    const item = { ...row, id: 'migrated-id', qty: 1.5, unit: 'kg', note: 'For Saturday', stockId: null };
    expect(isManualShoppingCheckable(item)).toBe(true);
    expect(isManualShoppingCheck({ id: item.id, expected: item, checked: true })).toBe(true);
    expect(isManualShoppingCheck({ id: 'other', expected: item, checked: true })).toBe(false);
    expect(isManualShoppingCheck({ id: item.id, expected: item, checked: false })).toBe(false);
  });

  it.each([
    { stockId: 'target' }, { productId: 'product' }, { auto: true },
    { id: 'physical-manual:["rice","g"]' }, { id: 'bought:legacy:item', done: true },
    { id: 'restock:item' }, { id: 'check:target', checkedFor: 'target' },
    { id: 'auto:stock' }, { id: 'rez:flour' }, { invalidated: true }, { qty: 0 }
  ])('does not send writes for a linked, derived, historical, or invalid row: %o', change => {
    const item = { ...row, ...change };
    const s = setup(item);
    expect(isManualShoppingCheckable(item)).toBe(false);
    expect(s.actions.toggleShopping(item.id)).toBe(false);
    expect(s.runInventoryWorkflow).not.toHaveBeenCalled();
    expect(s.update).not.toHaveBeenCalled();
    expect(s.setMessage).toHaveBeenCalled();
  });

  it('checks a physical recipe row without changing its pending status',()=>{
    const item={id:'physical-manual:["rice","g"]',name:'Rice',unit:'g',qty:250,done:false};
    const s=setup(item);
    s.actions.toggleShopping(item.id);
    expect(s.runInventoryWorkflow).toHaveBeenCalledWith('set_normalized_manual_shopping_checked',{id:item.id,expected:item,checked:true});
    const checked={...item,cartChecked:true};
    const t=setup(checked);t.actions.toggleShopping(item.id);
    expect(t.runInventoryWorkflow).toHaveBeenCalledWith('set_normalized_manual_shopping_checked',{id:item.id,expected:checked,checked:false});
    expect(item.done).toBe(false);
  });

  it('preserves the prior v1 route', () => {
    const s = setup({ ...row, id: 'legacy' }, false);
    s.actions.toggleShopping('legacy');
    expect(s.update).toHaveBeenCalledOnce();
    expect(s.runInventoryWorkflow).not.toHaveBeenCalled();
  });
});
