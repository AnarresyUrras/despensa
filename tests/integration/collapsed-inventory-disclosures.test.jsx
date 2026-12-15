import { describe, expect, test } from 'vitest';
import { screen, within } from '@testing-library/react';
import { click, renderApp, state, type } from '../helpers.jsx';
import { createFreezerLayout } from '../../src/features/freezer/freezerLayoutRules.js';

const pet = { id: 'pet-food', name: 'Testfutter', location: 'Haustiere', closed: 6, opened: 0, unit: 'Dosen' };
const pantry = () => renderApp({ categories: [
  { id: 'pets', name: 'Haustiere' }, { id: 'pantry', name: 'Schrank 1' }
], stock: [pet, { ...pet, id: 'rice', name: 'Reis', location: 'Schrank 1' }] }, 'Vorrat');
const locationToggle = name => screen.getByRole('button', { name: `Lagerort ${name}`, exact: true });

describe('Default inventory disclosures', () => {
  test('all pantry categories start collapsed, including pet supplies', () => {
    pantry();
    const before = state();
    expect(locationToggle('Haustiere').getAttribute('aria-expanded')).toBe('false');
    expect(locationToggle('Schrank 1').getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Testfutter', { selector: 'b.sc-name' })).toBeNull();
    click(locationToggle('Haustiere'));
    expect(locationToggle('Schrank 1').getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: 'Automatischer Verbrauch: Testfutter' })).toBeNull();
    click(locationToggle('Haustiere'));
    expect(locationToggle('Haustiere').getAttribute('aria-expanded')).toBe('false');
    expect(state()).toEqual(before);
  });

  test('search temporarily reveals matches and restores manual expansion afterward', () => {
    pantry();
    click(locationToggle('Schrank 1'));
    const before = state();
    const search = screen.getByPlaceholderText('Produkt suchen…');
    type(search, 'Testfutter');
    expect(locationToggle('Haustiere').getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Testfutter', { selector: 'b.sc-name' })).toBeTruthy();
    type(search, '');
    expect(locationToggle('Haustiere').getAttribute('aria-expanded')).toBe('false');
    expect(locationToggle('Schrank 1').getAttribute('aria-expanded')).toBe('true');
    expect(state()).toEqual(before);
  });

  test('a newly created pantry category starts collapsed', () => {
    renderApp({}, 'Vorrat');
    click(screen.getByRole('button', { name: 'Haustiere hinzufügen' }));
    expect(locationToggle('Haustiere').getAttribute('aria-expanded')).toBe('false');
  });

  test('freezer sections and levels start folded and search reveals occupied levels', () => {
    const layout = createFreezerLayout({ name: 'Test freezer', levels: 2, rows: 1, columns: 1 });
    const meal = { id: 'm1', name: 'Test soup', date: '2026-01-01', portions: 3,
      location: layout.name, box: layout.compartments[0].id };
    const loose = { ...meal, id: 'm2', name: 'Loose dish', location: '', box: '' };
    const empty = { ...loose, id: 'm3', name: 'Empty dish', portions: 0 };
    renderApp({ freezerLayouts: [layout], freezerMeals: [meal, loose, empty] }, 'Gefrierschrank');
    const before = state();
    const freezer = screen.getByRole('region', { name: layout.name });
    for (const section of [freezer, screen.getByRole('region', { name: 'Nicht zugeordnet' }),
      screen.getByRole('region', { name: 'Leere Gerichte' })]) {
      expect(section.querySelector('details').open).toBe(false);
    }
    click(freezer.querySelector('summary'));
    const first = within(freezer).getByRole('region', { name: 'Ebene 1' });
    expect(first.querySelector('details').open).toBe(false);
    click(first.querySelector('summary'));
    expect(first.querySelector('details').open).toBe(true);
    expect(within(first).getByRole('button', { name: 'Details: Test soup' }).getAttribute('aria-expanded')).toBe('false');
    type(screen.getByPlaceholderText('Gericht suchen…'), 'Test soup');
    expect(freezer.querySelector('details').open).toBe(true);
    expect(within(freezer).getByRole('button', { name: 'Details: Test soup' })).toBeTruthy();
    type(screen.getByPlaceholderText('Gericht suchen…'), '');
    expect(freezer.querySelector('details').open).toBe(false);
    expect(state()).toEqual(before);
  });
});
