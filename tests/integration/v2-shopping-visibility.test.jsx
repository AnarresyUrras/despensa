import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ShoppingView } from '../../src/features/shopping/ShoppingView.jsx';
import { createShoppingActions } from '../../src/features/shopping/shoppingActions.js';
import { projectShoppingState, selectShoppingItems } from '../../src/features/shopping/shoppingRequirements.js';
import { fromNormalizedRows, selectResolvedStock } from '../../src/domain/normalizedHousehold.js';
import { i18n } from '../../src/i18n/index.js';

const { t } = i18n.forLocale('es');
const name = 'Arroz de prueba';
const suggestion = 'auto:rice';
const decision = { id: 'dismiss:' + suggestion, dismissalFor: suggestion, name, qty: 1, auto: true, done: false,
  dismissedUntil: Date.now() + 86400000, decisionToken: 'fictional-token' };
const manual = { id: 'manual', name: 'Té de prueba', qty: 1, done: false };
const household = '00000000-0000-4000-8000-000000000001';
const location = 'loc-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const product = 'product-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const row = (kind, id, fields) => ({ household_id: household, kind, id, data: { id, ...fields } });
const stock = [{ id: 'rice', productId: product, locationId: location, min: 2, closed: 1, opened: 0, openedRemaining: null }];
const snapshot = shopping => fromNormalizedRows([
  row('location', location, { type: 'custom', customName: 'Fictional pantry' }),
  row('product', product, { name, ean: '', categoryId: null, defaultLocationId: location,
    stockUnit: 'pieces', packSize: 1, packUnit: 'pieces' }),
  row('stock', stock[0].id, stock[0]),
  ...shopping.map(item => row('shopping', item.id, item))
], household);

afterEach(cleanup);

it('hides and restores a suggestion through the v2 workflow, not legacy updates', () => {
  const update = vi.fn();
  const runInventoryWorkflow = vi.fn();
  const dataRef = { current: snapshot([manual]) };
  const actions = createShoppingActions({ supabase: {}, dataRef, update, runInventoryWorkflow, setMessage: vi.fn(), t });
  const view = () => {
    const projection = projectShoppingState({ ...dataRef.current, stock: selectResolvedStock(dataRef.current) });
    const items = selectShoppingItems(projection);
    return <ShoppingView t={t} items={items} shoppingName="" doneCount={0} isEditing={() => false}
      purchaseData={dataRef.current} dismissedItems={projection.shopping.filter(item => item.dismissalFor)}
      deleteItem={actions.deleteItem} restoreItem={actions.restoreItem}/>;
  };
  const ui = render(view());
  fireEvent.click(screen.getByRole('button', { name: t('shopping.menu.actions', { name }) }));
  fireEvent.click(screen.getByRole('button', { name: t('shopping.menu.hideItem', { name }) }));
  expect(runInventoryWorkflow).toHaveBeenLastCalledWith('set_normalized_shopping_suggestion_visibility',
    { id: suggestion, hidden: true, name, qty: 1 });
  expect(update).not.toHaveBeenCalled();

  dataRef.current = { ...dataRef.current, shopping: [manual, decision] };
  ui.rerender(view());
  expect(screen.queryByRole('button', { name: t('shopping.menu.actions', { name }) })).toBeNull();
  fireEvent.click(screen.getByText(t('shopping.dismissed.heading', { count: 1 })));
  fireEvent.click(screen.getByRole('button', { name: t('shopping.dismissed.restoreItem', { name }) }));
  expect(runInventoryWorkflow).toHaveBeenLastCalledWith('set_normalized_shopping_suggestion_visibility',
    { id: suggestion, hidden: false, expected: decision });
  expect(screen.getByText(manual.name)).toBeTruthy();
  expect(update).not.toHaveBeenCalled();

  // The confirmation snapshot contains only the decision change. Projection
  // recalculates from today's inventory rather than restoring an old quantity.
  dataRef.current = { ...dataRef.current, shopping: [manual], stock: [{ ...stock[0], min: 1 }] };
  ui.rerender(view());
  expect(screen.queryByRole('button', { name: t('shopping.menu.actions', { name }) })).toBeNull();
  expect(screen.getByText(manual.name)).toBeTruthy();
});

it('refuses to hide a checked or resolved suggestion', () => {
  const update = vi.fn();
  const runInventoryWorkflow = vi.fn();
  const dataRef = { current: snapshot([
    { id: 'check:' + suggestion, checkedFor: suggestion, qty: 1, unit: 'Stück', auto: true, done: false }
  ]) };
  const actions = createShoppingActions({ supabase: {}, dataRef, update, runInventoryWorkflow, setMessage: vi.fn(), t });
  expect(actions.deleteItem(suggestion)).toBe(false);
  dataRef.current = { ...dataRef.current, stock: [{ ...stock[0], closed: 3 }], shopping: [] };
  expect(actions.deleteItem(suggestion)).toBe(false);
  expect(runInventoryWorkflow).not.toHaveBeenCalled();
});
