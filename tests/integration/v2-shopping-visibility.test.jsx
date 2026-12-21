import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ShoppingView } from '../../src/features/shopping/ShoppingView.jsx';
import { createShoppingActions } from '../../src/features/shopping/shoppingActions.js';
import { projectShoppingState, selectShoppingItems } from '../../src/features/shopping/shoppingRequirements.js';
import { i18n } from '../../src/i18n/index.js';

const { t } = i18n.forLocale('es');
const name = 'Arroz de prueba';
const suggestion = 'auto:rice';
const decision = { id: 'dismiss:' + suggestion, dismissalFor: suggestion, name, qty: 1, auto: true, done: false,
  dismissedUntil: Date.now() + 86400000, decisionToken: 'fictional-token' };
const manual = { id: 'manual', name: 'Té de prueba', qty: 1, done: false };
const stock = [{ id: 'rice', name, min: 2, closed: 1, opened: 0, unit: 'Stk' }];

afterEach(cleanup);

it('hides and restores a suggestion through the v2 workflow, not legacy updates', () => {
  const update = vi.fn();
  const runInventoryWorkflow = vi.fn();
  const dataRef = { current: { storageVersion: 2, shopping: [manual], stock, cooks: [], freezerMeals: [] } };
  const actions = createShoppingActions({ supabase: {}, dataRef, update, runInventoryWorkflow, setMessage: vi.fn(), t });
  const view = () => {
    const projection = projectShoppingState(dataRef.current);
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
  const dataRef = { current: { storageVersion: 2, shopping: [
    { id: 'check:' + suggestion, checkedFor: suggestion, qty: 1, unit: 'Stk', auto: true, done: false }
  ], stock, cooks: [], freezerMeals: [] } };
  const actions = createShoppingActions({ supabase: {}, dataRef, update, runInventoryWorkflow, setMessage: vi.fn(), t });
  expect(actions.deleteItem(suggestion)).toBe(false);
  dataRef.current = { ...dataRef.current, stock: [{ ...stock[0], closed: 3 }], shopping: [] };
  expect(actions.deleteItem(suggestion)).toBe(false);
  expect(runInventoryWorkflow).not.toHaveBeenCalled();
});
