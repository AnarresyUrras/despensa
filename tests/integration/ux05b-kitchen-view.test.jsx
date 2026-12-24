import { describe, expect, test, beforeEach, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { click, field, renderApp, state, type } from '../helpers.jsx';

beforeEach(() => {
  vi.stubGlobal('matchMedia', query => ({ matches: query === '(max-width: 767px)',
    addEventListener() {}, removeEventListener() {} }));
});

const view = name => within(screen.getByRole('group', { name: 'Produktansicht' })).getByRole('button', { name });
const kitchen = () => screen.getByRole('region', { name: 'Meine Küche – Wandansicht' });

describe('UX-05B: kitchen elevation', () => {
  test('opens the explicitly unmapped preview and switches walls without writing inventory', () => {
    renderApp({}, 'Vorrat');
    const before = state();
    click(view('Meine Küche'));
    expect(view('Meine Küche').getAttribute('aria-pressed')).toBe('true');
    expect(within(kitchen()).getByText(/Beispielansicht/)).toBeTruthy();
    const walls = within(kitchen()).getByRole('group', { name: 'Küchenwand auswählen' });
    expect(within(walls).getByRole('button', { name: 'Küchenwand 1' }).getAttribute('aria-pressed')).toBe('true');
    click(within(walls).getByRole('button', { name: 'Küchenwand 2' }));
    expect(within(walls).getByRole('button', { name: 'Küchenwand 2' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(kitchen()).getByRole('combobox', { name: 'Möbel auswählen' })).toBeTruthy();
    click(within(kitchen()).getByRole('button', { name: 'Alle Lagerorte anzeigen' }));
    const location = screen.getByRole('button', { name: 'Lagerort Schrank 1', exact: true });
    expect(location.getAttribute('aria-expanded')).toBe('false');
    click(location);
    expect(screen.getAllByRole('button', { name: 'Geschlossene Packung verbrauchen: Reis' })).toHaveLength(1);
    expect(state()).toEqual(before);
    click(view('Meine Küche'));
    expect(screen.queryByRole('region', { name: 'Meine Küche – Wandansicht' })).toBeNull();
    expect(state()).toEqual(before);
  });

  test('keeps an active product editor mounted when toggling the kitchen view', () => {
    renderApp({}, 'Vorrat');
    click(screen.getByRole('button', { name: 'Lagerort Schrank 1', exact: true }));
    click(screen.getByRole('button', { name: 'Reis Aktionen' }));
    click(screen.getByTitle('Bearbeiten'));
    type(field('Produkt'), 'Fictional unsaved name');
    click(view('Meine Küche'));
    expect(field('Produkt').value).toBe('Fictional unsaved name');
    click(view('Meine Küche'));
    expect(field('Produkt').value).toBe('Fictional unsaved name');
    expect(state().stock[0].name).toBe('Reis');
  });
});
