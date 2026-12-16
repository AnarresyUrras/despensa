import { describe, test, expect, beforeEach, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderExpandedInventoryApp as renderApp, state, click, type, field } from '../helpers.jsx';

beforeEach(() => {
  vi.stubGlobal('matchMedia', query => ({ matches: query === '(max-width: 767px)',
    addEventListener() {}, removeEventListener() {} }));
});

const view = name => within(
  screen.getByRole('group', { name: 'Produktansicht' })
).getByRole('button', { name });

const product = () => screen.getByText('Reis', {
  selector: 'b.sc-name'
}).closest('.stock-card');

describe('UX-05: responsive pantry layout', () => {
  test('uses one responsive product layout without redundant view controls', () => {
    renderApp({}, 'Vorrat');

    const before = state();

    expect(screen.queryByRole('button', { name: 'Liste' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Karten' })).toBeNull();

    expect(product().parentElement.classList.contains(
      'inventory-product-layout--responsive'
    )).toBe(true);

    expect(screen.getAllByTitle(
      'Geschlossene Packung verbrauchen'
    )).toHaveLength(1);

    expect(state()).toEqual(before);
  });

  test('preserves inventory when toggling the kitchen view', () => {
    renderApp({}, 'Vorrat');

    const before = state();

    click(view('Meine Küche'));
    expect(view('Meine Küche').getAttribute('aria-pressed')).toBe('true');

    click(view('Meine Küche'));
    expect(view('Meine Küche').getAttribute('aria-pressed')).toBe('false');

    expect(state()).toEqual(before);
  });

  test('preserves an unfinished edit while toggling the kitchen view', () => {
    renderApp({}, 'Vorrat');

    click(screen.getByRole('button', { name: 'Reis Aktionen' }));
    click(screen.getByTitle('Bearbeiten'));
    type(field('Produkt'), 'Test Reis');

    click(view('Meine Küche'));
    click(view('Meine Küche'));

    expect(field('Produkt').value).toBe('Test Reis');
    expect(state().stock[0].name).toBe('Reis');

    click(screen.getByText('Speichern'));
    expect(state().stock[0].name).toBe('Test Reis');
  });

  test('consumes only the selected quantity', () => {
    renderApp({}, 'Vorrat');

    click(within(product()).getByRole('button', {
      name: 'Geschlossene Packung verbrauchen: Reis'
    }));

    expect(state().stock[0]).toMatchObject({
      closed: 1, opened: 1
    });

    click(within(product()).getByRole('button', {
      name: 'Geöffnete Packung verbrauchen: Reis'
    }));

    expect(state().stock[0]).toMatchObject({
      closed: 1, opened: 0
    });

    expect(within(product()).getByRole('button', {
      name: 'Geöffnete Packung verbrauchen: Reis'
    }).disabled).toBe(true);
  });

  test('displays both package state icons with accessible labels', () => {
    renderApp({}, 'Vorrat');

    expect(product().querySelectorAll(
      '.inventory-quantity-icon'
    )).toHaveLength(2);

    expect(within(product()).getByTitle('Geschlossen')).toBeTruthy();
    expect(within(product()).getByTitle('Geöffnet')).toBeTruthy();
  });

  test('groups locations and marks expanded locations', () => {
    renderApp({}, 'Vorrat');

    const location = product().closest('.inventory-location');

    expect(location.parentElement.classList.contains(
      'inventory-locations-grid'
    )).toBe(true);

    expect(location.classList.contains(
      'inventory-location--expanded'
    )).toBe(true);
  });
});

describe('RECIPE-03 package size display (#135)', () => {
  test.each([
    [500, 'g', '500 g'],
    [400, 'ml', '400 ml'],
    [6, 'Stk', '6 Stk']
  ])('displays package metadata: %s %s', (size, unit, expected) => {
    renderApp({
      stock: [{
        id: 's1', name: 'Reis', location: 'Schrank 1',
        closed: 2, opened: 1, unit: 'Packungen',
        packSize: size, packUnit: unit
      }]
    }, 'Vorrat');

    expect(within(product()).getByText(
      `Packungen · ${expected}`
    )).toBeTruthy();
  });

  test('does not display unknown package metadata', () => {
    renderApp({}, 'Vorrat');

    expect(within(product()).getByText('Packungen')).toBeTruthy();
    expect(product().textContent).not.toMatch(/null|undefined|NaN/);
  });
});
