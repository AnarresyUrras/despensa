import { describe, test, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderExpandedInventoryApp as renderApp, state, click, type, field } from '../helpers.jsx';

const view = name => within(screen.getByRole('group', { name: 'Produktansicht' })).getByRole('button', { name });
const product = () => screen.getByText('Reis', { selector: 'b.sc-name' }).closest('.stock-card');

describe('UX-05: pantry product views', () => {
  test('switches layouts without changing stock or duplicating product controls', () => {
    renderApp({}, 'Vorrat');
    const before = state();
    expect(view('Liste').getAttribute('aria-pressed')).toBe('true');
    expect(product().parentElement.classList.contains('inventory-product-layout--list')).toBe(true);
    click(view('Karten'));
    expect(view('Karten').getAttribute('aria-pressed')).toBe('true');
    expect(view('Liste').getAttribute('aria-pressed')).toBe('false');
    expect(product().parentElement.classList.contains('inventory-product-layout--cards')).toBe(true);
    expect(screen.getAllByTitle('Geschlossene Packung verbrauchen')).toHaveLength(1);
    expect(state()).toEqual(before);
    click(view('Liste'));
    expect(product().parentElement.classList.contains('inventory-product-layout--list')).toBe(true);
  });

  test('preserves an unfinished edit while switching layouts', () => {
    renderApp({}, 'Vorrat');
    click(screen.getByRole('button', { name: 'Reis Aktionen' }));
    click(screen.getByTitle('Bearbeiten'));
    type(field('Produkt'), 'Test Reis');
    click(view('Karten'));
    expect(field('Produkt').value).toBe('Test Reis');
    expect(state().stock[0].name).toBe('Reis');
    click(screen.getByText('Speichern'));
    expect(state().stock[0].name).toBe('Test Reis');
  });

  test('consumes only the selected quantity in either display mode', () => {
    renderApp({}, 'Vorrat');
    click(view('Karten'));
    click(within(product()).getByRole('button', { name: 'Geschlossene Packung verbrauchen: Reis' }));
    expect(state().stock[0]).toMatchObject({ closed: 1, opened: 1 });
    click(view('Liste'));
    click(within(product()).getByRole('button', { name: 'Geöffnete Packung verbrauchen: Reis' }));
    expect(state().stock[0]).toMatchObject({ closed: 1, opened: 0 });
    expect(within(product()).getByRole('button', { name: 'Geöffnete Packung verbrauchen: Reis' }).disabled).toBe(true);
  });
});
