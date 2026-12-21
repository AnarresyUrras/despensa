import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ShoppingView } from '../../src/features/shopping/ShoppingView.jsx';

const manual = { id: 'manual-shopping:fixture', name: 'Hafer', qty: 1, done: false };
const recipe = { id: 'physical-manual:["reis","g"]', name: 'Reis', qty: 300, unit: 'g', done: false };
const automatic = { id: 'auto:flour', name: 'Mehl', qty: 1, done: false, auto: true, stockId: 'flour' };
const bought = { id: 'bought:legacy:stock', name: 'Zucker', qty: 1, done: true, stockId: 'historical' };
afterEach(cleanup);

it('only enables standalone manual checkboxes in the v2 shopping list', () => {
  const toggleShopping = vi.fn();
  const items = [manual, recipe, automatic, bought];
  const props = { items, purchaseData: { storageVersion: 2, shopping: items },
    shoppingName: '', isEditing: () => false, toggleShopping, doneCount: 1 };
  const display = render(<ShoppingView {...props}/>);
  const btn = name => screen.getByRole('button', { name, exact: true });
  for (const name of ['Reis abhaken', 'Mehl abhaken', 'Zucker abhaken aufheben']) {
    expect(btn(name).disabled).toBe(true);
    fireEvent.click(btn(name));
  }
  expect(toggleShopping).not.toHaveBeenCalled();
  expect(btn('Hafer abhaken').disabled).toBe(false);
  fireEvent.click(btn('Hafer abhaken'));
  expect(toggleShopping).toHaveBeenCalledWith(manual.id);
  const completed = [{ ...manual, done: true }, ...items.slice(1)];
  display.rerender(<ShoppingView {...props} items={completed}
    purchaseData={{ storageVersion: 2, shopping: completed }} doneCount={2}/>);
  expect(btn('Hafer abhaken aufheben').disabled).toBe(false);
  expect(btn('Hafer abhaken aufheben').getAttribute('aria-pressed')).toBe('true');
});
