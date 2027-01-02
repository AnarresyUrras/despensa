import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { click, renderApp, state } from '../helpers.jsx';
import { ShoppingView } from '../../src/features/shopping/ShoppingView.jsx';

const stock = { id: 's1', name: 'Fictional rice', location: 'Schrank 1', closed: 0,
  opened: 0, min: 2, unit: 'Packungen' };
const manual = { id: 'm1', name: 'Fictional bread', qty: 1, done: false };
const button = name => screen.getByRole('button', { name });
const row = name => button(name + ' Aktionen').closest('.shopping-row');

function hideRice() {
  click(button(stock.name + ' Aktionen'));
  click(button(stock.name + ' entfernen'));
}

describe('UX-04 shopping origins and hidden requirements', () => {
  it('distinguishes manual entries from minimum-stock requirements', () => {
    renderApp({ stock: [stock], shopping: [manual] }, 'Einkaufsliste');
    expect(within(row(manual.name)).getByText('Manuell')).toBeTruthy();
    const automatic = within(row(stock.name));
    expect(automatic.getByText('Automatisch')).toBeTruthy();
    expect(automatic.getByText('Mindestbestand', { selector: 'span' })).toBeTruthy();
    expect(automatic.queryByRole('group', { name: stock.name + ' Menge' })).toBeNull();
  });

  it('preserves the full reason, including a combined recipe and minimum-stock note', () => {
    const note = 'Rezept: Fictional stew · Mindestbestand';
    render(<ShoppingView items={[{ ...manual, auto: true, note }]} doneCount={0}
      shoppingName="" setShoppingName={() => {}} isEditing={() => false}/>);
    expect(within(row(manual.name)).getByText(note, { selector: 'span' })).toBeTruthy();
  });

  it('distinguishes a checked stock requirement from a confirmed purchase', () => {
    renderApp({ stock: [stock] }, 'Einkaufsliste');
    click(button(stock.name + ' abhaken'));
    click(screen.getByRole('button', { name: /^Erledigt \d+$/ }));
    expect(within(row(stock.name)).getByText('Kauf noch nicht bestätigt.')).toBeTruthy();
    expect(state().stock[0].closed).toBe(0);
    click(button('Kauf erfassen'));
    fireEvent.change(screen.getByLabelText(/Gekaufte Einheiten/), { target: { value: '2' } });
    click(button('Einkauf bestätigen'));
    expect(state().stock[0].closed).toBe(2);
    expect(screen.queryByText('Kauf noch nicht bestätigt.')).toBeNull();
  });

  it('keeps hidden decisions outside progress and restores the current requirement', () => {
    renderApp({ stock: [stock], shopping: [manual] }, 'Einkaufsliste');
    hideRice();
    expect(screen.queryByRole('button', { name: stock.name + ' Aktionen' })).toBeNull();
    expect(screen.getByRole('progressbar').max).toBe(1);
    const summary = screen.getByText('Ausgeblendete Produkte (1)');
    const disclosure = summary.closest('details');
    expect(disclosure.open).toBe(false);
    expect(within(disclosure).getByText(stock.name, { selector: 'b' })).toBeTruthy();
    expect(disclosure.querySelector('.shopping-row-quantity')).toBeNull();
    disclosure.open = true;
    click(button(stock.name + ' wiederherstellen'));
    expect(screen.queryByText('Ausgeblendete Produkte (1)')).toBeNull();
    expect(screen.getByRole('progressbar').max).toBe(2);
    expect(state().shopping.find(item => item.id === 'auto:s1').qty).toBe(2);
    expect(state().stock[0].closed).toBe(0);
  });
});
