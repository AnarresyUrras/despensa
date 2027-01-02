import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { fromNormalizedRows, selectResolvedStock } from '../../src/domain/normalizedHousehold.js';
import { ShoppingView } from '../../src/features/shopping/ShoppingView.jsx';
import { createShoppingActions } from '../../src/features/shopping/shoppingActions.js';
import { selectShoppingItems } from '../../src/features/shopping/shoppingRequirements.js';

afterEach(cleanup);

const household = '00000000-0000-4000-8000-000000000001';
const location = 'loc-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const product = 'product-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const restock = 'restock:00000000-0000-4000-8000-000000000002';
const listItem = { id: restock, name: 'Beans', unit: 'cans', qty: 2, done: false, stockId: 'stock-a', productId: product };
const mark = { id: 'check:' + restock, checkedFor: restock, name: 'Beans', qty: 2, unit: 'cans', auto: true, done: false };
const target = { stockId: 'stock-a', productId: product, locationId: location, stockUnit: 'cans' };
const row = (kind, id, fields) => ({ household_id: household, kind, id, data: { id, ...fields } });
function snapshot({ inventoryUnit = 'cans', shopping = [listItem] } = {}) {
  return fromNormalizedRows([
    row('location', location, { type: 'cabinet', number: 1, customName: null }),
    row('product', product, { name: 'Beans', ean: '', categoryId: null, defaultLocationId: location,
      stockUnit: inventoryUnit, packSize: null, packUnit: null }),
    row('stock', 'stock-a', { productId: product, locationId: location, closed: 3, opened: 0, min: 0, openedRemaining: null }),
    ...shopping.map(item => row('shopping', item.id, item))
  ], household);
}

const button = name => screen.getByRole('button', { name, exact: true });
function setup(initial) {
  const dataRef = { current: initial };
  const setMessage = vi.fn(), runInventoryWorkflow = vi.fn();
  const actions = createShoppingActions({ supabase: {}, dataRef, setMessage, runInventoryWorkflow });
  const view = data => <ShoppingView items={selectShoppingItems(data).map(item => ({ ...item, purchaseReady: false }))}
    purchaseData={data} shoppingName="" stock={selectResolvedStock(data)} locations={[{ id: location, name: 'Schrank 1' }]}
    isEditing={() => false} doneCount={0} toggleShopping={actions.toggleShopping}
    registerReviewedShoppingPurchase={actions.registerReviewedShoppingPurchase}/>;
  const display = render(view(initial));
  return { actions, setMessage, runInventoryWorkflow, rerender(data) {
    dataRef.current = data;
    display.rerender(view(data));
  } };
}

test('marks and unmarks a linked restock without allowing generic quantity or removal edits', () => {
  const { runInventoryWorkflow, rerender } = setup(snapshot());
  expect(button('Beans abhaken').disabled).toBe(false);
  expect(screen.queryByRole('button', { name: 'Beans Aktionen' })).toBe(null);
  expect(screen.queryByRole('group', { name: 'Beans Menge' })).toBe(null);
  fireEvent.click(button('Beans abhaken'));
  expect(runInventoryWorkflow).toHaveBeenLastCalledWith('mutate_normalized_restock_shopping_item', {
    mode: 'check', shopping: listItem, expectedCheck: null, checked: true
  });
  rerender(snapshot({ shopping: [listItem, mark] }));
  fireEvent.click(screen.getByRole('button', { name: /^Erledigt \d+$/ }));
  expect(button('Beans abhaken aufheben').getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(button('Beans abhaken aufheben'));
  expect(runInventoryWorkflow).toHaveBeenLastCalledWith('mutate_normalized_restock_shopping_item', {
    mode: 'check', shopping: listItem, expectedCheck: mark, checked: false
  });
});

test('reviews a partial purchase against the exact normalized placement, without needing package size or price', () => {
  const { runInventoryWorkflow } = setup(snapshot({ shopping: [listItem, mark] }));
  fireEvent.click(screen.getByRole('button', { name: /^Erledigt \d+$/ }));
  expect(button('Kauf erfassen').disabled).toBe(false);
  fireEvent.click(button('Kauf erfassen'));
  const form = screen.getByRole('form', { name: 'Manuellen Einkauf erfassen' });
  expect(within(form).queryByLabelText('Produkt im Vorrat')).toBe(null);
  expect(within(form).queryByLabelText('Füllmenge je Einheit')).toBe(null);
  fireEvent.change(within(form).getByLabelText('Gekaufte Einheiten (Dosen)'), { target: { value: '1' } });
  expect(within(form).getByRole('status').textContent).toContain('1 Dosen');
  fireEvent.click(within(form).getByRole('button', { name: 'Einkauf bestätigen' }));
  expect(runInventoryWorkflow).toHaveBeenCalledExactlyOnceWith('mutate_normalized_restock_shopping_item', {
    mode: 'purchase', shopping: listItem, expectedCheck: mark, target, packages: 1
  }, expect.any(Function), [], expect.any(String));
});

test('rejects a stale change from a second actor and disables a mismatched purchase unit', () => {
  const data = snapshot();
  const { runInventoryWorkflow, rerender } = setup(data);
  fireEvent.click(button('Kauf erfassen'));
  fireEvent.change(screen.getByLabelText('Gekaufte Einheiten (Dosen)'), { target: { value: '1' } });
  rerender(snapshot({ shopping: [{ ...listItem, qty: 1 }] }));
  fireEvent.click(button('Einkauf bestätigen'));
  expect(screen.getByRole('alert').textContent).toContain('geändert');
  expect(runInventoryWorkflow).not.toHaveBeenCalled();
  cleanup();
  setup(snapshot({ inventoryUnit: 'jars' }));
  expect(button('Beans abhaken').disabled).toBe(true);
  expect(button('Kauf erfassen').disabled).toBe(true);
});
