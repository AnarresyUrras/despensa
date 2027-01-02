import { describe, expect, it } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { click, field, renderApp, state, type } from '../helpers.jsx';

const items = [
  { id: 'a', name: 'Fictional oats', qty: 2, done: false },
  { id: 'b', name: 'Fictional bread', qty: 1, done: true },
  { id: 'c', name: 'Fictional oat milk', qty: 1, done: true }
];
const search = () => screen.getByRole('searchbox', { name: 'Liste durchsuchen' });
const checkbox = name => screen.queryByRole('button', { name });

describe('UX-04 shopping add and search', () => {
  it('filters both completion groups without changing global progress or stored data', () => {
    renderApp({ shopping: items }, 'Einkaufsliste');
    const before = state().shopping;
    type(search(), '  OAT  ');
    expect(checkbox('Fictional oats abhaken')).toBeTruthy();
    expect(checkbox('Fictional oat milk abhaken aufheben')).toBeTruthy();
    expect(checkbox('Fictional bread abhaken aufheben')).toBeNull();
    expect(screen.getByText('2 von 3 Produkten angezeigt')).toBeTruthy();
    expect(screen.getByRole('progressbar').max).toBe(3);
    expect(screen.getByRole('progressbar').value).toBe(2);
    expect(state().shopping).toEqual(before);
    expect(screen.queryByRole('button', { name: /Erledigtes aufräumen/ })).toBeNull();
  });

  it('clears an unmatched query and restores keyboard focus', () => {
    renderApp({ shopping: items }, 'Einkaufsliste');
    type(search(), 'not present');
    expect(screen.getByText('Keine passenden Produkte gefunden.')).toBeTruthy();
    click(screen.getByRole('button', { name: 'Suche zurücksetzen' }));
    expect(search().value).toBe('');
    expect(document.activeElement).toBe(search());
    expect(checkbox('Fictional bread abhaken aufheben')).toBeNull();
    click(screen.getByRole('button', { name: /^Erledigt \d+$/ }));
    expect(checkbox('Fictional bread abhaken aufheben')).toBeTruthy();
    type(search(), 'oats');
    fireEvent.keyDown(search(), { key: 'Escape' });
    expect(search().value).toBe('');
  });

  it('keeps an active editor and its draft visible during filtering', () => {
    renderApp({ shopping: items }, 'Einkaufsliste');
    click(screen.getByRole('button', { name: 'Fictional oats Aktionen' }));
    click(screen.getByTitle('Bearbeiten'));
    type(field('Produkt'), 'Fictional draft');
    type(search(), 'bread');
    expect(field('Produkt').value).toBe('Fictional draft');
    click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('button', { name: 'Fictional oats Aktionen' })).toBeNull();
    expect(state().shopping.find(item => item.id === 'a').name).toBe('Fictional oats');
  });

  it('adds through the existing form without treating the search as a product', () => {
    renderApp({ shopping: items }, 'Einkaufsliste');
    type(search(), 'bread');
    type(screen.getByLabelText('Produkt hinzufügen'), 'Fictional tea');
    click(screen.getByRole('button', { name: 'Hinzufügen' }));
    expect(state().shopping.some(item => item.name === 'Fictional tea')).toBe(true);
    expect(state().shopping.some(item => item.name === 'bread')).toBe(false);
    expect(search().value).toBe('bread');
    expect(screen.getByLabelText('Produkt hinzufügen').value).toBe('');
  });
});
