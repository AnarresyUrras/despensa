import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ShoppingView } from '../../src/features/shopping/ShoppingView.jsx';
import { selectShoppingItems } from '../../src/features/shopping/shoppingRequirements.js';

const manual = { id: 'manual-shopping:fixture', name: 'Hafer', qty: 1, done: false };
const recipe = { id: 'physical-manual:["reis","g"]', name: 'Reis', qty: 300, unit: 'g', done: false };
const automatic = { id: 'auto:flour', name: 'Mehl', qty: 1, done: false, auto: true, stockId: 'flour' };
const invalidRecipe = { ...recipe, id: 'physical-manual:invalid', name: 'Ungültig' };
const linkedStock = { id: 'manual-shopping:stock', name: 'Nudeln', qty: 1, done: false, stockId: 'target' };
const bought = { id: 'bought:legacy:stock', name: 'Zucker', qty: 1, done: true, stockId: 'historical' };
afterEach(cleanup);

it('enables standalone and valid pending recipe cart checkboxes, not protected or invalid rows', () => {
  const toggleShopping = vi.fn();
  const items = [manual, recipe, automatic, bought, invalidRecipe, linkedStock];
  const props = { items, purchaseData: { storageVersion: 2, shopping: items },
    shoppingName: '', isEditing: () => false, toggleShopping, doneCount: 1 };
  const display = render(<ShoppingView {...props}/>);
  const btn = name => screen.getByRole('button', { name, exact: true });
  fireEvent.click(screen.getByRole('button', { name: /^Erledigt \d+$/ }));
  for (const name of ['Mehl abhaken', 'Zucker abhaken aufheben', 'Ungültig abhaken', 'Nudeln abhaken']) {
    expect(btn(name).disabled).toBe(true);
    fireEvent.click(btn(name));
  }
  expect(toggleShopping).not.toHaveBeenCalled();
  expect(btn('Hafer abhaken').disabled).toBe(false);
  fireEvent.click(btn('Hafer abhaken'));
  expect(toggleShopping).toHaveBeenCalledWith(manual.id);
  expect(btn('Reis abhaken').disabled).toBe(false);
  fireEvent.click(btn('Reis abhaken'));
  expect(toggleShopping).toHaveBeenLastCalledWith(recipe.id);
  const completed = [{ ...manual, done: true }, { ...recipe, cartChecked: true }, ...items.slice(2)];
  display.rerender(<ShoppingView {...props} items={selectShoppingItems({shopping:completed,stock:[]})}
    purchaseData={{ storageVersion: 2, shopping: completed }} doneCount={2}/>);
  expect(btn('Hafer abhaken aufheben').disabled).toBe(false);
  expect(btn('Hafer abhaken aufheben').getAttribute('aria-pressed')).toBe('true');
  expect(btn('Reis abhaken aufheben').disabled).toBe(false);
  expect(btn('Reis abhaken aufheben').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByText('Im Einkaufswagen')).toBeTruthy();
  expect(completed[1].done).toBe(false);
  fireEvent.click(btn('Reis abhaken aufheben'));
  expect(toggleShopping).toHaveBeenLastCalledWith(recipe.id);
});
