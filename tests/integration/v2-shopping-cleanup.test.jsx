import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ShoppingView } from '../../src/features/shopping/ShoppingView.jsx';
import { createLocaleFormatters, i18n } from '../../src/i18n/index.js';

const { t } = i18n.forLocale('es');
const pending = { id: 'todo', name: 'Fictional oats', qty: 1, done: false };
const completed = { id: 'physical-manual:["zwiebeln, mittelgroß","Stk"]',
  name: 'Zwiebeln, mittelgroß', qty: 2, unit: 'Stk', done: true };
const bought = { id: 'bought:legacy:stock', name: 'Fictional milk', qty: 1, done: true, stockId: 'old' };

afterEach(cleanup);

it('offers clearing only eligible completions and explains why purchases are kept', () => {
  const clearDone = vi.fn();
  const view = items => <ShoppingView t={t} formats={createLocaleFormatters('es')}
    items={items} purchaseData={{ storageVersion: 2, shopping: items }}
    shoppingName="" isEditing={() => false} doneCount={items.filter(item => item.done).length} clearDone={clearDone}/>;
  const r = render(view([pending, completed, bought]));
  expect(screen.getByRole('button', { name: 'Completados 2' }).getAttribute('aria-expanded')).toBe('false');
  expect(screen.getByText(t('shopping.cleanup.protected')).hidden).toBe(false);
  expect(screen.queryByRole('button', { name: 'Quitar los completados (1)', exact: true })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Completados \d+$/ }));
  const button = screen.getByRole('button', { name: 'Quitar los completados (1)', exact: true });
  expect(screen.queryByRole('button', { name: 'Quitar los completados (2)', exact: true })).toBeNull();
  expect(screen.getByText(t('shopping.cleanup.protected'))).toBeTruthy();
  fireEvent.click(button);
  expect(clearDone).toHaveBeenCalledOnce();
  r.rerender(view([pending, bought]));
  expect(screen.queryByRole('button', { name: /Quitar los completados/u })).toBeNull();
  expect(screen.getByText(pending.name)).toBeTruthy();
  expect(screen.getByText(bought.name)).toBeTruthy();
});
