import { describe, expect, it, vi } from 'vitest';
import { isManualShoppingAdd } from '../../src/domain/normalizedManualShopping.js';
import { createShoppingActions } from '../../src/features/shopping/shoppingActions.js';

const make = ({ value = '  Café y té  ', normalized = true, cloud = true } = {}) => {
  const update = vi.fn(), runInventoryWorkflow = vi.fn(), setShoppingName = vi.fn(), setMessage = vi.fn();
  const data = { storageVersion: normalized ? 2 : 1, shopping: [{ id: 'existing', name: 'Rice', done: true, qty: 3 }] };
  const actions = createShoppingActions({ supabase: cloud ? {} : null, dataRef: { current: data },
    shoppingName: value, update, runInventoryWorkflow, setShoppingName, setMessage, formRetry: vi.fn() });
  return { ...actions, data, update, runInventoryWorkflow, setShoppingName, setMessage };
};

describe('v2 manual shopping additions', () => {
  it('passes only the trimmed name to the normalized workflow, without rewriting existing rows', () => {
    const s = make();
    s.addShopping({ preventDefault: vi.fn() });
    expect(s.update).not.toHaveBeenCalled();
    expect(s.runInventoryWorkflow).toHaveBeenCalledWith(
      'add_normalized_manual_shopping_item', { name: 'Café y té' }, expect.any(Function)
    );
    expect(s.setShoppingName).not.toHaveBeenCalled();
    expect(s.data.shopping).toHaveLength(1);
    s.runInventoryWorkflow.mock.calls[0][2]();
    const [reset] = s.setShoppingName.mock.calls[0];
    expect(reset('  Café y té  ')).toBe('');
    expect(reset('A different draft')).toBe('A different draft');
  });

  it.each([{ cloud: false }, { normalized: false }])('keeps the original add flow outside v2 cloud: %o', opts => {
    const s = make(opts);
    s.addShopping({ preventDefault: vi.fn() });
    const [mutate] = s.update.mock.calls[0];
    mutate(s.data);
    expect(s.data.shopping.at(-1)).toMatchObject({ name: 'Café y té', qty: 1, done: false });
    expect(s.runInventoryWorkflow).not.toHaveBeenCalled();
  });

  it('does not send an invalid name or discard the draft', () => {
    const s = make({ value: 'x'.repeat(301) });
    expect(s.addShopping({ preventDefault: vi.fn() })).toBe(false);
    expect(s.setMessage).toHaveBeenCalled();
    expect(s.runInventoryWorkflow).not.toHaveBeenCalled();
    expect(s.setShoppingName).not.toHaveBeenCalled();
  });

  it.each([null, {}, [], { name: '' }, { name: ' a' }, { name: 'a\nb' }, { name: 'a', qty: 2 }])(
    'rejects malformed or linked payload %o', value => expect(isManualShoppingAdd(value)).toBe(false)
  );

  it('counts Unicode code points in a non-empty name', () => {
    expect(isManualShoppingAdd({ name: '🍎'.repeat(300) })).toBe(true);
    expect(isManualShoppingAdd({ name: '🍎'.repeat(301) })).toBe(false);
  });
});
