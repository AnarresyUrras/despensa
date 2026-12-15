import { expect, test, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderApp as renderCollapsedApp, renderExpandedInventoryApp as renderApp, click, state, type, isoDay } from '../helpers.jsx';
import { createFreezerLayout } from '../../src/features/freezer/freezerLayoutRules.js';

const layout = createFreezerLayout({ name: 'Fictional freezer', levels: 2, rows: 1, columns: 1 });
const [a, b] = layout.compartments;
const meal = { id: 'm1', name: 'Fictional soup', date: '2026-01-01', portions: 9, small: 2,
  location: layout.name, box: a.id, portionLocations: [
    { location: layout.name, box: a.id, medium: 6, small: 1 },
    { location: layout.name, box: b.id, medium: 1, small: 1 }
  ] };

test('shows allocated quantities in physical columns with compact photo-less cards', () => {
  renderApp({ freezerLayouts: [layout], freezerMeals: [meal] }, 'Gefrierschrank');
  const freezer = screen.getByRole('region', { name: layout.name });
  const first = within(freezer).getByRole('region', { name: 'Ebene 1' });
  const second = within(freezer).getByRole('region', { name: 'Ebene 2' });
  expect(first.querySelector('.freezer-compact-portions b').textContent).toBe('7');
  expect(second.querySelector('.freezer-compact-portions b').textContent).toBe('2');
  expect(first.querySelector('.freezer-compact-placeholder')).toBeTruthy();
  expect(first.querySelector('.plan-photo')).toBeNull();
  const details = within(second).getByRole('button', { name: 'Details: Fictional soup' });
  click(details);
  expect(details.getAttribute('aria-expanded')).toBe('true');
  expect(within(first).getByRole('button', { name: 'Details: Fictional soup' }).getAttribute('aria-expanded')).toBe('false');
  expect(state().freezerMeals[0].portionLocations).toEqual(meal.portionLocations);
});

test('edits a split meal only once and keeps the original total', () => {
  renderApp({ freezerLayouts: [layout], freezerMeals: [meal] }, 'Gefrierschrank');
  const second = screen.getByRole('region', { name: 'Ebene 2' });
  click(within(second).getByRole('button', { name: 'Details: Fictional soup' }));
  click(within(second).getByTitle('Bearbeiten'));
  expect(screen.getAllByLabelText('Portionen M (normal)')).toHaveLength(1);
  expect(screen.getByLabelText('Portionen M (normal)').value).toBe('7');
  expect(screen.getByLabelText('Portionen S (klein)').value).toBe('2');
  expect(state().freezerMeals[0].portions).toBe(9);
});


test('keeps recipe details and mutation actions collapsed until explicitly opened', () => {
  renderApp({ freezerLayouts: [layout], freezerMeals: [meal] }, 'Gefrierschrank');
  const first = screen.getByRole('region', { name: 'Ebene 1' });
  const second = screen.getByRole('region', { name: 'Ebene 2' });
  const disclosure = within(second).getByRole('button', { name: 'Details: Fictional soup' });
  const panel = document.getElementById(disclosure.getAttribute('aria-controls'));
  expect(panel.hidden).toBe(true);
  expect(within(second).queryByTitle('Bearbeiten')).toBeNull();
  expect(within(second).queryByTitle('Gericht löschen')).toBeNull();
  click(disclosure);
  expect(panel.hidden).toBe(false);
  expect(disclosure.getAttribute('aria-expanded')).toBe('true');
  expect(within(second).getByRole('button', { name: '1 M entnehmen' })).toBeTruthy();
  expect(within(second).getByTitle('Bearbeiten')).toBeTruthy();
  expect(within(second).getByTitle('Gericht löschen')).toBeTruthy();
  expect(within(second).getByText(/Aktionen: gesamtes Gericht/)).toBeTruthy();
  expect(within(second).getByText(/Fictional freezer · Box 2 \(2 P\.\)/)).toBeTruthy();
  expect(within(first).queryByTitle('Bearbeiten')).toBeNull();
  click(disclosure);
  expect(panel.hidden).toBe(true);
  expect(disclosure.getAttribute('aria-expanded')).toBe('false');
  expect(within(second).queryByTitle('Bearbeiten')).toBeNull();
  expect(state().freezerMeals[0].portionLocations).toEqual(meal.portionLocations);
});


test('filters by storage group without changing the displayed allocation or inventory', () => {
  const other = createFreezerLayout({ name: 'Other freezer', levels: 1, rows: 1, columns: 1 });
  const loose = { id: 'm2', name: 'Unassigned meal', date: '2026-01-01', portions: 3, small: 0, location: '', box: '' };
  const empty = { ...loose, id: 'm3', name: 'Empty meal', portions: 0 };
  renderApp({ freezerLayouts: [layout, other], freezerMeals: [meal, loose, empty] }, 'Gefrierschrank');
  const before = state().freezerMeals;
  const filterOptions = screen.getByText('Filter und Sortierung').closest('details');
  filterOptions.open = true;
  type(screen.getByLabelText('Lagerort filtern'), `freezer:${layout.id}`);
  expect(screen.queryByRole('region', { name: other.name })).toBeNull();
  expect(screen.queryByText(loose.name)).toBeNull();
  expect(screen.getByRole('region', { name: 'Ebene 1' }).querySelector('.freezer-compact-portions b').textContent).toBe('7');
  type(screen.getByPlaceholderText('Gericht suchen…'), 'not found');
  expect(screen.queryByText(meal.name)).toBeNull();
  expect(screen.getByText('Keine passenden Gerichte.')).toBeTruthy();
  type(screen.getByPlaceholderText('Gericht suchen…'), '');
  type(screen.getByLabelText('Lagerort filtern'), 'unassigned');
  expect(screen.queryByRole('region', { name: layout.name })).toBeNull();
  expect(screen.getByText(loose.name)).toBeTruthy();
  type(screen.getByLabelText('Lagerort filtern'), 'empty');
  expect(screen.getByText(empty.name)).toBeTruthy();
  click(screen.getByRole('button', { name: 'Lagerort und Kategorie zurücksetzen' }));
  expect(screen.getByRole('region', { name: layout.name })).toBeTruthy();
  expect(state().freezerMeals).toEqual(before);
});


test('keeps physical groups in reading order without a scroll-only inventory region', () => {
  const secondFreezer = createFreezerLayout({ name: 'Fictional chest', levels: 3, rows: 1, columns: 1 });
  renderApp({ freezerLayouts: [layout, secondFreezer], freezerMeals: [meal] }, 'Gefrierschrank');
  const first = screen.getByRole('region', { name: layout.name });
  const second = screen.getByRole('region', { name: secondFreezer.name });
  expect(first.style.getPropertyValue('--freezer-column-count')).toBe('2');
  expect(second.style.getPropertyValue('--freezer-column-count')).toBe('3');
  const columns = within(second).getByRole('group', { name: `Bestand – ${secondFreezer.name}` });
  expect(columns.hasAttribute('tabindex')).toBe(false);
  expect(within(columns).getAllByRole('region').map(region => region.getAttribute('aria-label')))
    .toEqual(['Ebene 1', 'Ebene 2', 'Ebene 3']);
});

test('keeps the compact add action accessible in the page heading and preserves the existing form', () => {
  renderApp({}, 'Gefrierschrank');
  const add = screen.getByRole('button', { name: 'Zubereitung erfassen' });
  expect(add.closest('.freezer-page-title')).toBeTruthy();
  expect(add.getAttribute('aria-expanded')).toBe('false');
  click(add);
  const close = screen.getByRole('button', { name: 'Schließen' });
  expect(close.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByPlaceholderText('z. B. Linseneintopf')).toBeTruthy();
  click(close);
  expect(screen.queryByPlaceholderText('z. B. Linseneintopf')).toBeNull();
});


test('marks empty physical levels and freezers as compact without hiding their names', () => {
  const chest = createFreezerLayout({ name: 'Fictional chest', levels: 3, rows: 1, columns: 1 });
  const unused = createFreezerLayout({ name: 'Unused freezer', levels: 2, rows: 1, columns: 1 });
  const stored = { ...meal, location: chest.name, box: chest.compartments[0].id, portions: 7, small: 0 };
  delete stored.portionLocations;
  const loose = { ...stored, id: 'm2', name: 'Unassigned soup', location: '', box: '' };
  renderApp({ freezerLayouts: [chest, unused], freezerMeals: [stored, loose] }, 'Gefrierschrank');
  const freezer = screen.getByRole('region', { name: chest.name });
  const groups = within(freezer).getByRole('group', { name: `Bestand – ${chest.name}` });
  expect(groups.dataset.singleOccupied).toBe('true');
  expect(within(groups).getAllByRole('region').map(region => region.dataset.empty)).toEqual(['false', 'true', 'true']);
  expect(within(groups).getByRole('region', { name: 'Ebene 2' }).textContent).toContain('0 Portionen');
  expect(screen.getByRole('region', { name: unused.name }).dataset.empty).toBe('true');
  expect(screen.getByRole('region', { name: 'Nicht zugeordnet' }).dataset.kind).toBe('unassigned');
  expect(state().freezerMeals).toMatchObject([stored, loose]);
});


test('keeps configured freezers in the main lane and loose recipes in a separate secondary lane', () => {
  const unused = createFreezerLayout({ name: 'Unused freezer', levels: 2, rows: 1, columns: 1 });
  const loose = { id: 'm2', name: 'Loose soup', date: '2026-01-01', portions: 3, small: 0, location: '', box: '' };
  const empty = { ...loose, id: 'm3', name: 'Empty soup', portions: 0 };
  renderApp({ freezerLayouts: [layout, unused], freezerMeals: [meal, loose, empty] }, 'Gefrierschrank');
  const first = screen.getByRole('region', { name: layout.name });
  const second = screen.getByRole('region', { name: unused.name });
  const unassigned = screen.getByRole('region', { name: 'Nicht zugeordnet' });
  const emptyRecipes = screen.getByRole('region', { name: 'Leere Gerichte' });
  expect(first.parentElement.className).toBe('freezer-inventory-primary');
  expect(first.parentElement).toBe(second.parentElement);
  expect(unassigned.parentElement.className).toBe('freezer-inventory-secondary');
  expect(unassigned.parentElement).toBe(emptyRecipes.parentElement);
  expect(first.parentElement.parentElement.dataset.hasBoth).toBe('true');
  expect(within(second).getByRole('region', { name: 'Ebene 1' }).querySelector('details').open).toBe(false);
  expect(emptyRecipes.querySelector('details').open).toBe(true);
});

test('keeps mobile physical groups folded and reveals empty recipes when explicitly filtered', () => {
  const originalMatchMedia = globalThis.matchMedia;
  globalThis.matchMedia = () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  try {
    const chest = createFreezerLayout({ name: 'Mobile chest', levels: 3, rows: 1, columns: 1 });
    const empty = { id: 'm3', name: 'Empty soup', date: '2026-01-01', portions: 0, small: 0, location: '', box: '' };
    renderCollapsedApp({ freezerLayouts: [chest], freezerMeals: [empty] }, 'Gefrierschrank');
    const freezer = screen.getByRole('region', { name: chest.name });
    expect(freezer.querySelector('details').open).toBe(false);
    click(freezer.querySelector('summary'));
    const groups = screen.getByRole('group', { name: `Bestand – ${chest.name}` });
    expect(within(groups).getAllByRole('region').map(region => region.querySelector('details').open)).toEqual([false, false, false]);
    const recipes = screen.getByRole('region', { name: 'Leere Gerichte' });
    expect(recipes.querySelector('details').open).toBe(false);
    click(screen.getByRole('button', { name: 'Leer (1)' }));
    expect(recipes.querySelector('details').open).toBe(true);
    expect(within(recipes).getByRole('button', { name: 'Details: Empty soup' })).toBeTruthy();
  } finally {
    globalThis.matchMedia = originalMatchMedia;
  }
});

test('reveals matching meals after a freezer section was manually folded', () => {
  const loose = { id: 'm2', name: 'Loose dish', date: '2026-01-01', portions: 3, small: 0, location: '', box: '' };
  renderApp({ freezerLayouts: [layout], freezerMeals: [meal, loose] }, 'Gefrierschrank');
  const freezer = screen.getByRole('region', { name: layout.name });
  freezer.querySelector('details').open = false;
  type(screen.getByPlaceholderText('Gericht suchen…'), 'Fictional soup');
  expect(freezer.querySelector('details').open).toBe(true);
  expect(within(freezer).getAllByRole('button', { name: 'Details: Fictional soup' })).toHaveLength(2);
});


test('shows planned portions on collapsed split meal cards as a whole-meal total', () => {
  const date = isoDay(1);
  renderApp({ freezerLayouts: [layout], freezerMeals: [meal], plan: [
    { id: `plan:${date}`, date, mealId: meal.id, mealName: meal.name, portions: 3, done: false }
  ] }, 'Gefrierschrank');
  for (const [level, allocated] of [['Ebene 1', '7'], ['Ebene 2', '2']]) {
    const region = screen.getByRole('region', { name: level });
    expect(within(region).getByRole('button', { name: `Details: ${meal.name}` }).getAttribute('aria-expanded')).toBe('false');
    expect(within(region).getByText('3 geplant (gesamt)')).toBeTruthy();
    expect(region.querySelector('.freezer-compact-portions b').textContent).toBe(allocated);
  }
  expect(state().freezerMeals[0].portionLocations).toEqual(meal.portionLocations);
});


test('reveals a folded freezer when every recipe matches the search', () => {
  renderApp({ freezerLayouts: [layout], freezerMeals: [meal] }, 'Gefrierschrank');
  const freezer = screen.getByRole('region', { name: layout.name });
  freezer.querySelector('details').open = false;
  type(screen.getByPlaceholderText('Gericht suchen…'), 'Fictional soup');
  expect(freezer.querySelector('details').open).toBe(true);
  expect(within(freezer).getAllByRole('button', { name: 'Details: Fictional soup' })).toHaveLength(2);
});
