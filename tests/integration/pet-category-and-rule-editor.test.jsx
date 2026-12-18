import { describe, test, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { renderApp, state, click, type, field } from '../helpers.jsx';

const product = { id: 'fixture-food', name: 'Testfutter', unit: 'Dosen' };

describe('PET-01 category and rule editor', () => {
  test('creates a real pet category and allows adding normal inventory', () => {
    renderApp({}, 'Vorrat');
    const before = state().stock;
    click(screen.getByRole('button', { name: 'Haustiere hinzufügen' }));
    expect(state().categories.filter(c => c.name === 'Haustiere')).toHaveLength(1);
    expect(state().stock).toEqual(before);
    expect(screen.queryByRole('button', { name: 'Haustiere hinzufügen' })).toBeNull();
    click(screen.getByRole('button', { name: 'Manuell hinzufügen' }));
    type(field('Produkt'), 'Testfutter');
    type(screen.getByRole('combobox', { name: 'Lagerort' }), state().categories.find(location => location.name === 'Haustiere').id);
    click(screen.getByRole('button', { name: 'Im Bestand speichern' }));
    expect(state().stock.find(item => item.name === 'Testfutter')).toMatchObject({ location: 'Haustiere', closed: 1 });
  });

  test('shows no consumption disclosure for products without a cloud rule', () => {
    renderApp({
      categories: [{ id: 'pets', name: 'Haustiere' }],
      stock: [{ ...product, location: 'Haustiere', closed: 6, opened: 0 }]
    }, 'Vorrat');
    const before = state();
    click(screen.getByRole('button', { name: 'Lagerort Haustiere', exact: true }));
    expect(screen.queryByRole('button', { name: 'Automatischer Verbrauch: Testfutter' })).toBeNull();
    expect(state()).toEqual(before);
  });

  test('does not offer a duplicate pet category with different capitalization', () => {
    renderApp({ categories: [{ id: 'pets', name: 'haustiere' }] }, 'Vorrat');
    expect(screen.queryByRole('button', { name: 'Haustiere hinzufügen' })).toBeNull();
  });

});
