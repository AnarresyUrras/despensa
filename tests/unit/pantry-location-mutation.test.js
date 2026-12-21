import { afterEach, describe, expect, test, vi } from 'vitest';
import { isPantryLocationMutation } from '../../src/domain/pantryLocationMutation.js';
import { createInventoryActions } from '../../src/features/inventory/inventoryActions.js';

const location = { id: 'loc-10000000-0000-4000-8000-000000000001', type: 'custom', customName: 'Keller' };
const freezer = { ...location, id: 'loc-10000000-0000-4000-8000-000000000002', customName: 'Gefrierschrank' };
const choice = { id: location.id, name: location.customName };

function harness(data = {}) {
  const update = vi.fn();
  const run = vi.fn(() => Promise.resolve(true));
  const setMessage = vi.fn();
  const actions = createInventoryActions({ supabase: {}, update, runInventoryWorkflow: run, setMessage,
    dataRef: { current: { storageVersion: 2, locations: [location, freezer], stock: [], categories: [],
      products: [], kitchenLayouts: [], ...data } } });
  return { actions, update, run, setMessage };
}

afterEach(() => vi.unstubAllGlobals());

describe('v2 pantry lifecycle', () => {
  test('creates an independent location using the original trimmed user label', async () => {
    const { actions, run, update } = harness();
    await expect(actions.addCategory('  Café y té  ')).resolves.toBe(true);
    expect(run).toHaveBeenCalledExactlyOnceWith('manage_normalized_pantry_location',
      { mode: 'create', name: 'Café y té' }, expect.any(Function));
    expect(update).not.toHaveBeenCalled();
  });

  test('rejects duplicate and freezer names before dispatch', () => {
    const { actions, run, setMessage } = harness();
    expect(actions.addCategory('  KeLLeR ')).toBe(false);
    expect(setMessage).toHaveBeenLastCalledWith('Diesen Lagerort gibt es schon.');
    expect(actions.addCategory('gefrierschrank')).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  test.each([
    { stock: [{ locationId: location.id, closed: 0 }] },
    { categories: [{ defaultLocationId: location.id }] },
    { products: [{ defaultLocationId: location.id }] },
    { kitchenLayouts: [{ walls: [{ furniture: [{ locationId: location.id }] }] }] }
  ])('does not delete a referenced location: %j', fixture => {
    const { actions, run, setMessage } = harness(fixture);
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    expect(actions.deleteCategory(choice)).toBe(false);
    expect(setMessage).toHaveBeenCalledOnce();
    expect(run).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
  });

  test('blocks stale and reserved choices; cancellation makes no request', async () => {
    const { actions, run, update } = harness();
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal('confirm', confirm);
    expect(actions.deleteCategory({ ...choice, name: 'Old name' })).toBe(false);
    expect(actions.deleteCategory({ id: freezer.id, name: freezer.customName })).toBe(false);
    expect(actions.deleteCategory(choice)).toBe(false);
    expect(run).not.toHaveBeenCalled();
    await expect(actions.deleteCategory(choice)).resolves.toBe(true);
    expect(run).toHaveBeenCalledExactlyOnceWith('manage_normalized_pantry_location',
      { mode: 'delete', locationId: location.id, expectedName: 'Keller' }, expect.any(Function));
    expect(update).not.toHaveBeenCalled();
  });

  test('legacy add and delete still use their original writer', () => {
    const { actions, run, update } = harness({ storageVersion: 1, categories: [{ ...choice }] });
    vi.stubGlobal('confirm', vi.fn(() => true));
    actions.addCategory('Otro lugar');
    actions.deleteCategory(choice);
    expect(update).toHaveBeenCalledTimes(2);
    expect(run).not.toHaveBeenCalled();
  });

  test('validates immutable request shapes including old names with outer whitespace', () => {
    expect(isPantryLocationMutation({ mode: 'create', name: 'Ático' })).toBe(true);
    expect(isPantryLocationMutation({ mode: 'create', name: ' Ático ' })).toBe(false);
    expect(isPantryLocationMutation({ mode: 'create', name: 'Ático', locationId: location.id })).toBe(false);
    expect(isPantryLocationMutation({ mode: 'delete', locationId: location.id, expectedName: ' Keller ' })).toBe(true);
    expect(isPantryLocationMutation({ mode: 'delete', locationId: '_other', expectedName: 'Other' })).toBe(false);
  });
});
