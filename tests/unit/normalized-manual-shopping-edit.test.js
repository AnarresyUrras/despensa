import { describe, expect, it, vi } from 'vitest';
import { isManualShoppingEdit, isManualShoppingRemoval } from '../../src/domain/normalizedManualShoppingEdit.js';
import { createShoppingActions } from '../../src/features/shopping/shoppingActions.js';

const row = { id: 'manual-shopping:x', name: 'Gefrierbeutel 1 Liter', qty: 1, done: false, note: 'Keep', stockId: null };
const values = { name: 'Gefrierbeutel 2 Liter', qty: 2.5 };

function setup(item = row, version = 2, original = item) {
  const update = vi.fn(), runInventoryWorkflow = vi.fn(), setMessage = vi.fn(), setEditing = vi.fn();
  const editing = { kind: 'shopping', id: item.id, original: structuredClone(original) };
  const actions = createShoppingActions({
    supabase: {}, dataRef: { current: { storageVersion: version, shopping: [item] } },
    update, runInventoryWorkflow, setMessage, setEditing, editing, formRetry: vi.fn(), t: key => key
  });
  return { actions, update, runInventoryWorkflow, setMessage, setEditing, editing };
}

describe('editing a manual v2 shopping row', () => {
  it('saves the name and decimal quantity through the scoped workflow, then closes the matching editor', () => {
    const s = setup();
    s.actions.saveShopping(row.id, { name: ' Gefrierbeutel 2 Liter ', qty: '2,5' });
    expect(s.runInventoryWorkflow).toHaveBeenCalledWith(
      'edit_normalized_manual_shopping_item', { id: row.id, expected: row, ...values }, expect.any(Function)
    );
    expect(s.setEditing).not.toHaveBeenCalled();
    s.runInventoryWorkflow.mock.calls[0][2]();
    const [close] = s.setEditing.mock.calls[0];
    const other = { kind: 'shopping', id: 'other' };
    expect(close(s.editing)).toBeNull();
    expect(close(other)).toBe(other);
    expect(s.update).not.toHaveBeenCalled();
    expect(row).toMatchObject({ name: 'Gefrierbeutel 1 Liter', qty: 1 });
  });

  it('uses the same workflow for the quantity buttons and skips no-op changes', () => {
    const s = setup();
    s.actions.changeQty(row.id, -1);
    expect(s.runInventoryWorkflow).not.toHaveBeenCalled();
    s.actions.changeQty(row.id, 1);
    expect(s.runInventoryWorkflow).toHaveBeenCalledExactlyOnceWith(
      'edit_normalized_manual_shopping_item', { id: row.id, expected: row, name: row.name, qty: 2 }, undefined
    );
  });

  it('does not overwrite a shopping item changed by another session while the form was open', () => {
    const updated = { ...row, qty: 3 };
    const s = setup(updated, 2, row);
    expect(s.actions.saveShopping(row.id, values)).toBe(false);
    expect(s.setMessage).toHaveBeenCalledWith('shopping.edit.conflict');
    expect(s.runInventoryWorkflow).not.toHaveBeenCalled();
    expect(s.setEditing).not.toHaveBeenCalled();
  });

  it.each([{ done: true }, { auto: true }, { stockId: 'target' }, { productId: 'product' },
    { id: 'physical-manual:["rice","g"]' }, { id: 'bought:legacy:x' }, { id: 'restock:x' }])(
    'does not edit linked, generated or completed entries: %o', changes => {
      const item = { ...row, ...changes };
      const s = setup(item);
      expect(s.actions.saveShopping(item.id, values)).toBe(false);
      expect(s.actions.changeQty(item.id, 1)).toBe(false);
      expect(s.runInventoryWorkflow).not.toHaveBeenCalled();
      expect(s.update).not.toHaveBeenCalled();
      expect(s.setMessage).toHaveBeenCalledWith('shopping.edit.manualOnly');
    }
  );

  it.each(['', 'abc', 'Infinity', -1, 0, Number.MAX_SAFE_INTEGER + 1])('rejects invalid quantities: %s', qty => {
    const s = setup();
    expect(s.actions.saveShopping(row.id, { ...values, qty })).toBe(false);
    expect(s.setMessage).toHaveBeenCalledWith('shopping.edit.invalidQty');
    expect(s.runInventoryWorkflow).not.toHaveBeenCalled();
  });

  it('validates name, identity, exact payload keys and no-op edits', () => {
    const payload = { id: row.id, expected: row, ...values };
    expect(isManualShoppingEdit(payload)).toBe(true);
    for (const changes of [{ name: '' }, { name: 'x'.repeat(301) }, { name: 'x\ny' },
      { id: 'other' }, { name: row.name, qty: row.qty }, { done: true }]) {
      expect(isManualShoppingEdit({ ...payload, ...changes })).toBe(false);
    }
  });

  it('preserves the v1 update path', () => {
    const s = setup(row, 1);
    s.actions.saveShopping(row.id, values);
    expect(s.update).toHaveBeenCalledOnce();
    expect(s.runInventoryWorkflow).not.toHaveBeenCalled();
  });
});

describe('removing a manually added v2 shopping row', () => {
  it.each([false, true])('requires confirmation and targets only the exact row (checked: %s)', done => {
    const item = { ...row, done };
    const s = setup(item);
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal('confirm', confirm);
    try {
      expect(s.actions.deleteItem(item.id)).toBe(false);
      expect(s.runInventoryWorkflow).not.toHaveBeenCalled();
      s.actions.deleteItem(item.id);
      expect(s.runInventoryWorkflow).toHaveBeenCalledExactlyOnceWith(
        'delete_normalized_manual_shopping_item', { id: item.id, expected: item }
      );
      expect(s.update).not.toHaveBeenCalled();
      expect(isManualShoppingRemoval({ id: item.id, expected: item, other: true })).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('removes a pending recipe ingredient with the exact canonical identity, not a linked or purchased row', () => {
    const item = { id: 'physical-manual:["kidneybohnen (dosenangabe)","g"]',
      name: 'Kidneybohnen (Dosenangabe)', qty: 480, unit: 'g', done: false };
    const s = setup(item);
    vi.stubGlobal('confirm', vi.fn(() => true));
    try {
      s.actions.deleteItem(item.id);
      expect(s.runInventoryWorkflow).toHaveBeenCalledExactlyOnceWith(
        'delete_normalized_manual_shopping_item', { id: item.id, expected: item }
      );
      for (const invalid of [{ done: true }, { qty: 0 }, { unit: 'ml' }, { name: 'Other' },
        { id: 'physical-manual:{' }, { productId: 'product' }, { catalogProductId: 'catalog' }]) {
        expect(isManualShoppingRemoval({ id: invalid.id ?? item.id, expected: { ...item, ...invalid } })).toBe(false);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([{ id: 'bought:legacy:x', done: true }, { id: 'physical-manual:["rice","g"]' }, { stockId: 'target' }])(
    'blocks removal of protected items: %o', changes => {
      const item = { ...row, ...changes };
      const s = setup(item);
      expect(s.actions.deleteItem(item.id)).toBe(false);
      expect(s.setMessage).toHaveBeenCalledWith('shopping.remove.manualOnly');
      expect(s.runInventoryWorkflow).not.toHaveBeenCalled();
      expect(s.update).not.toHaveBeenCalled();
    }
  );
});
