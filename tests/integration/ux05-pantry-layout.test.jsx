import { describe, expect, test, beforeEach, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { click, renderExpandedInventoryApp as renderApp, state } from '../helpers.jsx';

beforeEach(() => {
  vi.stubGlobal('matchMedia', query => ({ matches: query === '(max-width: 767px)',
    addEventListener() {}, removeEventListener() {} }));
});

describe('UX-05: pantry responsive structure and accessible locations', () => {
  test('labels location regions and associates the disclosure with its product content', () => {
    renderApp({}, 'Vorrat');
    const region = screen.getByRole('region', { name: 'Schrank 1' });
    const toggle = within(region).getByRole('button', { name: 'Lagerort Schrank 1', exact: true });
    const content = document.getElementById(toggle.getAttribute('aria-controls'));
    expect(region.contains(content)).toBe(true);
    expect(content.hidden).toBe(false);
    const before = state();
    click(toggle);
    expect(content.hidden).toBe(true);
    click(toggle);
    expect(content.hidden).toBe(false);
    expect(state()).toEqual(before);
  });

  test('keeps one shared toolbar and one set of quantity controls in the responsive layout', () => {
    renderApp({}, 'Vorrat');
    const toolbar = screen.getByRole('group', { name: 'Produktansicht' });
    expect(toolbar.closest('.inventory-list-toolbar')).toBeTruthy();
    expect(screen.getAllByPlaceholderText('Produkt suchen…')).toHaveLength(1);
    expect(within(toolbar).queryByRole('button', { name: 'Karten' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Geschlossene Packung verbrauchen: Reis' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Geöffnete Packung verbrauchen: Reis' })).toHaveLength(1);
    expect(within(toolbar).queryByRole('button', { name: 'Liste' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Geschlossene Packung verbrauchen: Reis' })).toHaveLength(1);
  });
});
