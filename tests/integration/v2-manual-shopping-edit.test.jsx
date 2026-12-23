import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { ShoppingView } from '../../src/features/shopping/ShoppingView.jsx';
import { createShoppingActions } from '../../src/features/shopping/shoppingActions.js';
import { createLocaleFormatters, i18n } from '../../src/i18n/index.js';

const row = { id: 'manual-shopping:fixture', name: 'Gefrierbeutel 1 Liter', qty: 1, done: false };
const recipe = { id: 'physical-manual:["reis","g"]', name: 'Reis', qty: 300, unit: 'g', done: false };
const { t } = i18n.forLocale('es');
const locale = { t, formats: createLocaleFormatters('es') };
const btn = name => screen.getByRole('button', { name, exact: true });
afterEach(cleanup);

it('saves from the Spanish edit form and removes only the confirmed manual item', () => {
  let confirm;
  const called = vi.fn();
  const legacyUpdate = vi.fn();
  function Harness() {
    const [item, setItem] = useState(row);
    const [editing, setEditing] = useState(null);
    const [mutationBusy, setMutationBusy] = useState(false);
    const data = { storageVersion: 2, shopping: item ? [item, recipe] : [recipe] };
    const { saveShopping, changeQty, deleteItem } = createShoppingActions({
      ...locale, supabase: {}, dataRef: { current: data }, setEditing, editing,
      setMessage: vi.fn(), update: legacyUpdate, runInventoryWorkflow: (action, payload, onSaved) => {
        called(action, payload);
        setMutationBusy(true);
        confirm = () => {
          setItem(action === 'delete_normalized_manual_shopping_item' ? null :
            { ...item, name: payload.name, qty: payload.qty });
          setMutationBusy(false);
          onSaved?.();
        };
      }
    });
    return <ShoppingView {...locale} items={data.shopping} purchaseData={data}
      shoppingName="" doneCount={0} mutationBusy={mutationBusy}
      isEditing={id => editing?.id === id} cancelEdit={() => setEditing(null)}
      saveShopping={saveShopping} changeQty={changeQty} deleteItem={deleteItem}
      startEdit={id => setEditing({ kind: 'shopping', id, original: item })} />;
  }

  render(<Harness/>);
  fireEvent.click(btn(t('shopping.menu.actions', { name: recipe.name })));
  expect(screen.queryByRole('button', { name: t('shopping.menu.editItem', { name: recipe.name }) })).toBeNull();
  expect(btn(t('shopping.menu.removeItem', { name: recipe.name }))).toBeTruthy();
  expect(screen.getByText('Añadido desde receta')).toBeTruthy();
  fireEvent.click(btn(t('shopping.menu.actions', { name: row.name })));
  fireEvent.click(btn(t('shopping.menu.editItem', { name: row.name })));
  fireEvent.change(screen.getByLabelText('Producto'), { target: { value: 'Gefrierbeutel 2 Liter' } });
  fireEvent.change(screen.getByLabelText('Cantidad'), { target: { value: '2.5' } });
  fireEvent.click(btn('Guardar'));
  expect(legacyUpdate).not.toHaveBeenCalled();
  expect(called).toHaveBeenCalledExactlyOnceWith('edit_normalized_manual_shopping_item', {
    id: row.id, expected: row, name: 'Gefrierbeutel 2 Liter', qty: 2.5
  });
  const form = screen.getByLabelText('Cantidad').closest('form');
  expect(within(form).getByRole('button', { name: t('common.actions.saving') }).disabled).toBe(true);
  act(() => confirm());
  expect(screen.queryByLabelText('Cantidad')).toBeNull();
  expect(screen.getByText('Gefrierbeutel 2 Liter')).toBeTruthy();
  expect(screen.getByText('2,5')).toBeTruthy();

  const confirmRemoval = vi.fn(() => true);
  vi.stubGlobal('confirm', confirmRemoval);
  try {
    const name = 'Gefrierbeutel 2 Liter';
    fireEvent.click(btn(t('shopping.menu.actions', { name })));
    fireEvent.click(btn(t('shopping.menu.removeItem', { name })));
    expect(confirmRemoval).toHaveBeenCalledWith(t('shopping.remove.confirm', { name }));
    expect(called).toHaveBeenNthCalledWith(2, 'delete_normalized_manual_shopping_item', {
      id: row.id, expected: { ...row, name, qty: 2.5 }
    });
    expect(screen.getByText(name)).toBeTruthy();
    act(() => confirm());
    expect(screen.queryByText(name)).toBeNull();
    expect(btn(t('shopping.row.check', { name: recipe.name })).disabled).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});
