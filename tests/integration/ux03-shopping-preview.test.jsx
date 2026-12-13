import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ShoppingPreview } from '../../src/features/dashboard/ShoppingPreview.jsx';
import { renderApp, state } from '../helpers.jsx';

const preview = () => within(screen.getByRole('region', { name: 'Offene Einkaufsliste' }));
const item = (id, extra = {}) => ({ id: String(id), name: `Product ${id}`, qty: 1, done: false, ...extra });

describe('UX-03: shopping preview', () => {
  it('uses the real open count, shows at most five items and preserves quantities and order', () => {
    const shopping = Array.from({ length: 7 }, (_, index) => item(index + 1));
    shopping[0].qty = 3;
    shopping.splice(1, 0, item('completed', { done: true }));
    renderApp({ shopping }, 'Übersicht');
    expect(preview().getByText('7 offen')).toBeTruthy();
    expect(preview().getAllByRole('listitem').map(row => row.textContent))
      .toEqual(['3× Product 1', 'Product 2', 'Product 3', 'Product 4', 'Product 5']);
    expect(preview().getByText('2 weitere Produkte')).toBeTruthy();
    expect(preview().queryByText('Product completed')).toBeNull();
  });

  it('uses singular overflow text and omits the overflow message at the preview limit', () => {
    const shopping = Array.from({ length: 6 }, (_, index) => item(index + 1));
    const onNavigate = vi.fn();
    const { rerender } = render(<ShoppingPreview shopping={shopping} onNavigate={onNavigate}/>);
    expect(preview().getByText('1 weiteres Produkt')).toBeTruthy();
    rerender(<ShoppingPreview shopping={shopping.slice(0, 5)} onNavigate={onNavigate}/>);
    expect(preview().queryByText(/weitere[s]? Produkt/)).toBeNull();
  });

  it('shows an honest empty state and keeps access to the full shopping list', () => {
    const onNavigate = vi.fn();
    render(<ShoppingPreview shopping={[item(1, { done: true })]} onNavigate={onNavigate}/>);
    expect(preview().getByText('0 offen')).toBeTruthy();
    expect(preview().getByText('Keine offenen Produkte.')).toBeTruthy();
    expect(preview().queryByRole('list')).toBeNull();
    fireEvent.click(preview().getByRole('button', { name: 'Einkaufsliste öffnen' }));
    expect(onNavigate).toHaveBeenCalledWith('shopping');
  });

  it('navigates to the existing shopping list without modifying household data', () => {
    renderApp({ shopping: [item(1)] }, 'Übersicht');
    const before = state();
    fireEvent.click(preview().getByRole('button', { name: 'Einkaufsliste öffnen' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Einkaufsliste' })).toBeTruthy();
    expect(state()).toEqual(before);
  });

  it('honors navigation guards and never offers a purchase or completion action', () => {
    const onNavigate = vi.fn();
    render(<ShoppingPreview shopping={[item(1)]} navigationDisabled onNavigate={onNavigate}/>);
    const buttons = preview().getAllByRole('button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0].disabled).toBe(true);
    fireEvent.click(buttons[0]);
    expect(onNavigate).not.toHaveBeenCalled();
  });
});
