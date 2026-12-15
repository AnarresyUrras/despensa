import { describe, expect, test } from 'vitest';
import { screen, within } from '@testing-library/react';
import { click, field, fixture, isoDay, renderExpandedInventoryApp as renderApp, state, type } from '../helpers.jsx';

const products = () => [
  { ...fixture().stock[0], min: 4, expiry: isoDay(3) },
  { id: 's2', name: 'Reis Vollkorn', location: 'Schrank 2', closed: 3, opened: 0, unit: 'Packungen', expiry: isoDay(20) },
  { id: 's3', name: 'Reis Nudeln', location: 'Test Lager', closed: 1, opened: 1, unit: 'Packungen', expiry: isoDay(-1) }
];
const search = () => screen.getByPlaceholderText('Produkt suchen…');
const status = () => screen.getByLabelText('Produktstatus');
const location = () => screen.getByLabelText('Lagerort filtern');
const selectLocation = name => type(location(), within(location()).getByRole('option', { name }).value);
const product = name => screen.queryByText(name, { selector: 'b.sc-name' });
const count = text => expect(screen.getByText(text)).toBeTruthy();

describe('UX-05: pantry search and filters', () => {
  test('searches case-insensitively across mapped and unmapped locations without writing inventory', () => {
    renderApp({ stock: products() }, 'Vorrat');
    const before = state();
    type(search(), 'REIS');
    count('3 von 3 Produkten');
    expect(product('Reis')).toBeTruthy();
    expect(product('Reis Vollkorn')).toBeTruthy();
    expect(product('Reis Nudeln')).toBeTruthy();
    selectLocation('Sonstige');
    count('1 von 3 Produkten');
    expect(product('Reis')).toBeNull();
    expect(product('Reis Nudeln')).toBeTruthy();
    click(screen.getByRole('button', { name: 'Filter zurücksetzen' }));
    count('3 von 3 Produkten');
    expect(search().value).toBe('REIS');
    expect(state()).toEqual(before);
  });

  test('combines location, search and status and distinguishes no matches from empty locations', () => {
    renderApp({ stock: products() }, 'Vorrat');
    type(status(), 'low');
    count('1 von 3 Produkten');
    expect(product('Reis')).toBeTruthy();
    type(status(), 'expiry');
    count('2 von 3 Produkten');
    expect(product('Reis Vollkorn')).toBeNull();
    type(status(), 'opened');
    count('2 von 3 Produkten');
    selectLocation('Schrank 2');
    count('0 von 3 Produkten');
    expect(screen.getByText('Keine passenden Produkte.')).toBeTruthy();
    click(screen.getByRole('button', { name: 'Filter zurücksetzen' }));
    selectLocation('Kühlschrank');
    expect(screen.getByText('Noch keine Produkte.')).toBeTruthy();
    type(search(), 'unmatched');
    expect(screen.getByText('Keine passenden Produkte.')).toBeTruthy();
  });

  test('preserves the mounted editor when search and filters exclude the edited product', () => {
    renderApp({ stock: products() }, 'Vorrat');
    click(screen.getByRole('button', { name: 'Reis Aktionen' }));
    click(screen.getByTitle('Bearbeiten'));
    type(field('Produkt'), 'Test Reis');
    type(search(), 'unmatched');
    selectLocation('Schrank 2');
    type(status(), 'low');
    expect(field('Produkt').value).toBe('Test Reis');
    expect(state().stock[0].name).toBe('Reis');
    click(screen.getByText('Speichern'));
    expect(state().stock[0].name).toBe('Test Reis');
    expect(screen.queryByLabelText('Produkt', { selector: 'input' })).toBeNull();
  });

  test('reveals filtered products in a collapsed location and restores the previous collapse state', () => {
    renderApp({ stock: products() }, 'Vorrat');
    const toggle = () => screen.getByRole('button', { name: 'Lagerort Schrank 1', exact: true });
    click(toggle());
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    type(status(), 'low');
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(product('Reis')).toBeTruthy();
    click(screen.getByRole('button', { name: 'Filter zurücksetzen' }));
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
  });
});
