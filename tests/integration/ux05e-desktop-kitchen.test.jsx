import { beforeEach, expect, test, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { click, field, renderApp, state, type } from '../helpers.jsx';

beforeEach(() => {
  vi.stubGlobal('matchMedia', query => ({ matches: query === '(min-width: 768px)',
    addEventListener() {}, removeEventListener() {} }));
});

const button = name => screen.getByRole('button', { name, exact: true });
const kitchen = () => screen.getByRole('region', { name: 'Meine Küche – Wandansicht' });

test('desktop switches between kitchen, movements and inventory without writing data', () => {
  renderApp({}, 'Vorrat');
  const before = state();
  const kitchenTab = button('Meine Küche');
  expect(kitchenTab.closest('.inventory-section-nav')).toBeTruthy();
  click(kitchenTab);
  expect(kitchenTab.getAttribute('aria-pressed')).toBe('true');
  expect(button('Bestand').getAttribute('aria-pressed')).toBe('false');
  const picker = within(kitchen()).getByRole('combobox', { name: 'Möbel auswählen' });
  const cupboard = within(picker).getByRole('option', { name: /^Küchenwand 1 – Unterschrank ·/ });
  fireEvent.change(picker, { target: { value: cupboard.value } });
  expect(picker.value).toBe(cupboard.value);
  expect(within(kitchen()).getByRole('button', { name: /^Küchenwand 1 – Unterschrank:.*Plan/ }).getAttribute('aria-pressed')).toBe('true');
  click(button('Küchenwand 2'));
  expect(within(picker).getByRole('option', { name: /^Küchenwand 2 – Hochschrank ·/ })).toBeTruthy();
  click(screen.getByRole('button', { name: /Bewegungen/ }));
  expect(screen.queryByRole('region', { name: 'Meine Küche – Wandansicht' })).toBeNull();
  expect(screen.getByText(/Noch keine Bewegungen/)).toBeTruthy();
  click(button('Meine Küche'));
  expect(kitchen()).toBeTruthy();
  click(button('Bestand'));
  expect(screen.queryByRole('region', { name: 'Meine Küche – Wandansicht' })).toBeNull();
  expect(state()).toEqual(before);
});

test('retains the same unsaved product editor when entering and leaving the desktop kitchen', () => {
  renderApp({}, 'Vorrat');
  click(button('Lagerort Schrank 1'));
  click(button('Reis Aktionen'));
  click(screen.getByTitle('Bearbeiten'));
  const editor = field('Produkt');
  type(editor, 'Fictional unsaved name');
  click(button('Meine Küche'));
  expect(within(screen.getByRole('region', { name: 'Produkte der Küche' })).getByLabelText('Produkt')).toBe(editor);
  expect(screen.queryByRole('region', { name: 'Schränke' })).toBeNull();
  expect(editor.closest('[hidden]')).toBeNull();
  expect(editor.value).toBe('Fictional unsaved name');
  click(button('Bestand'));
  expect(field('Produkt')).toBe(editor);
  expect(editor.value).toBe('Fictional unsaved name');
  expect(state().stock[0].name).toBe('Reis');
});
