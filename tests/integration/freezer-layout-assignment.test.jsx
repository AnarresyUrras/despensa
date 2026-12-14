import { describe, test, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderApp, click, type, state, mealCard, buttonIn } from '../helpers.jsx';
import { createFreezerLayout } from '../../src/features/freezer/freezerLayoutRules.js';

const layoutFixture = () => createFreezerLayout({ name: 'Testtruhe', levels: 2, rows: 2, columns: 1 });
const mealFixture = box => ({ id: 'm1', name: 'Test Suppe', portions: 3, small: 1,
  date: '2026-01-01', location: 'Großer Gefrierschrank', box, recipeText: 'Test recipe', recipeUrl: 'https://example.invalid/recipe',
  photoPath: 'fictional/photo.webp', pdfPath: 'fictional/recipe.pdf',
  ingredients: [{ stockId: '', name: 'Test Salz', qty: 1 }] });
const choose = name => click(screen.getByRole('button', { name: `Box auswählen: ${name}` }));
const openLayout = () => click(screen.getByRole('button', { name: 'Lagerorte' }));

describe('FREEZER-01: visual meal assignment', () => {
  test('selects a compartment when creating a meal and displays its label', () => {
    const layout = layoutFixture();
    renderApp({ freezerLayouts: [layout], freezerMeals: [] }, 'Gefrierschrank');
    click(screen.getByRole('button', { name: 'Zubereitung erfassen' }));
    type(screen.getByPlaceholderText('z. B. Linseneintopf'), 'Neue Suppe');
    click(within(screen.getByRole('group', { name: 'Ebene im Plan' })).getByRole('button', { name: 'Untere Ebene' }));
    choose('Box 3');
    click(screen.getByRole('button', { name: 'Gericht speichern' }));
    expect(state().freezerMeals[0]).toMatchObject({ name: 'Neue Suppe', location: layout.name, box: layout.compartments[2].id });
    click(buttonIn(mealCard('Neue Suppe'), 'Details'));
    expect(mealCard('Neue Suppe').textContent).toContain('Testtruhe · Box 3');
    expect(mealCard('Neue Suppe').textContent).not.toContain(layout.compartments[2].id);
  });

  test('opens only the location form from an unassigned meal and preserves its data', () => {
    const layout = layoutFixture();
    renderApp({ freezerLayouts: [layout], freezerMeals: [mealFixture('Alte Box')] }, 'Gefrierschrank');
    const before = state().freezerMeals[0];
    openLayout();
    click(within(screen.getByRole('region', { name: 'Nicht zugeordnet' })).getByRole('button', { name: /Test Suppe zuordnen \/ verschieben/ }));
    const move = screen.getByRole('form', { name: 'Gericht verschieben' });
    expect(move.querySelector('input[type="file"]')).toBeNull();
    expect(move.querySelector('select')).toBeNull();
    expect(move.querySelector('textarea')).toBeNull();
    expect(move.querySelector('input[type="number"]')).toBeNull();
    expect(within(move).queryByText('Name des Gerichts')).toBeNull();
    choose('Box 2');
    click(within(move).getByRole('button', { name: 'Speichern' }));
    expect(state().freezerMeals[0]).toEqual({ ...before, location: layout.name, box: layout.compartments[1].id });
    expect(state().freezerLog).toEqual([]);
    const target = screen.getByRole('region', { name: 'Box 2, 3 Portionen' });
    const tile = within(target).getByRole('button', { name: /Test Suppe zuordnen/ });
    expect(within(tile).getByText('Test Suppe')).toBeTruthy();
    expect(within(tile).getByText('3 P.')).toBeTruthy();
  });

  test('renamed compartments display their current name and cancelled moves do not persist', () => {
    const layout = layoutFixture();
    layout.compartments[0].name = 'Suppen';
    renderApp({ freezerLayouts: [layout], freezerMeals: [mealFixture(layout.compartments[0].id)] }, 'Gefrierschrank');
    click(buttonIn(mealCard('Test Suppe'), 'Details'));
    expect(mealCard('Test Suppe').textContent).toContain('Testtruhe · Suppen');
    const before = state().freezerMeals[0];
    openLayout();
    click(screen.getByRole('button', { name: /Test Suppe zuordnen/ }));
    click(within(screen.getByRole('group', { name: 'Ebene im Plan' })).getByRole('button', { name: 'Untere Ebene' }));
    choose('Box 4');
    click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(state().freezerMeals[0]).toEqual(before);
  });

  test('freezer buttons preview different layouts without changing the saved assignment', () => {
    const first = layoutFixture();
    const second = createFreezerLayout({ name: 'Kleine Truhe', levels: 1, rows: 1, columns: 3 });
    renderApp({ freezerLayouts: [first, second], freezerMeals: [mealFixture(first.compartments[3].id)] }, 'Gefrierschrank');
    const before = state().freezerMeals[0];
    openLayout();
    const grid = screen.getByRole('region', { name: first.name });
    click(within(grid).getByRole('button', { name: 'Untere Ebene' }));
    click(within(grid).getByRole('button', { name: /Test Suppe zuordnen/ }));
    const move = screen.getByRole('form', { name: 'Gericht verschieben' });
    const group = within(move).getByRole('group', { name: 'Gefrierschrank im Plan' });
    const firstButton = within(group).getByRole('button', { name: first.name });
    const secondButton = within(group).getByRole('button', { name: second.name });
    const save = within(move).getByRole('button', { name: 'Speichern' });
    expect(move.querySelector('select')).toBeNull();
    expect(firstButton.getAttribute('aria-pressed')).toBe('true');
    expect(within(move).getByRole('button', { name: 'Box auswählen: Box 4' }).getAttribute('aria-pressed')).toBe('true');
    click(secondButton);
    expect(secondButton.getAttribute('aria-pressed')).toBe('true');
    expect(firstButton.getAttribute('aria-pressed')).toBe('false');
    expect(within(move).queryByRole('button', { name: 'Untere Ebene' })).toBeNull();
    expect(within(move).getAllByRole('button', { name: /^Box auswählen:/ })).toHaveLength(3);
    expect(save.disabled).toBe(true);
    expect(state().freezerMeals[0]).toEqual(before);
    click(firstButton);
    expect(within(move).getByRole('button', { name: 'Untere Ebene' }).getAttribute('aria-pressed')).toBe('true');
    click(secondButton);
    click(within(move).getByRole('button', { name: 'Box auswählen: Box 3' }));
    expect(save.disabled).toBe(false);
    expect(state().freezerMeals[0]).toEqual(before);
    click(save);
    expect(state().freezerMeals[0]).toEqual({ ...before, location: second.name, box: second.compartments[2].id });
  });

  test('moves an entire meal between freezers without changing portions', () => {
    const first = layoutFixture();
    const second = createFreezerLayout({ name: 'Kleine Truhe', levels: 1, rows: 1, columns: 1 });
    renderApp({ freezerLayouts: [first, second], freezerMeals: [mealFixture(first.compartments[0].id)] }, 'Gefrierschrank');
    const before = state().freezerMeals[0];
    openLayout();
    click(screen.getByRole('button', { name: /Test Suppe zuordnen \/ verschieben/ }));
    click(within(screen.getByRole('group', { name: 'Gefrierschrank im Plan' })).getByRole('button', { name: second.name }));
    choose('Box 1');
    click(screen.getByRole('button', { name: 'Speichern' }));
    expect(state().freezerMeals[0]).toEqual({ ...before, location: second.name, box: second.compartments[0].id });
  });
});

test('FREEZER-01: saves selected M/S quantities in local mode without duplicating recipes', () => {
  const first = layoutFixture();
  const second = createFreezerLayout({ name: 'Kleine Truhe', levels: 1, rows: 1, columns: 1 });
  renderApp({ freezerLayouts: [first, second], freezerMeals: [mealFixture(first.compartments[0].id)] }, 'Gefrierschrank');
  const before = state().freezerMeals[0];
  openLayout();
  click(screen.getByRole('button', { name: /Test Suppe zuordnen/ }));
  const move = within(screen.getByRole('form', { name: 'Gericht verschieben' }));
  click(move.getByRole('button', { name: 'S-Portionen verringern' }));
  click(move.getByRole('button', { name: second.name }));
  choose('Box 1');
  expect(move.getByText('1 Portionen verbleiben · 2 Portionen verschieben')).toBeTruthy();
  expect(move.getByRole('button', { name: 'Speichern' }).disabled).toBe(false);
  expect(state().freezerMeals[0]).toEqual(before);
  click(move.getByRole('button', { name: 'Speichern' }));
  expect(state().freezerMeals).toEqual([{ ...before, portionLocations: [
    { location: before.location, box: before.box, medium: 0, small: 1 },
    { location: second.name, box: second.compartments[0].id, medium: 2, small: 0 }
  ] }]);
  expect(state().freezerLog).toEqual([]);
  expect(screen.getByRole('region', { name: 'Box 1, 1 Portionen' })).toBeTruthy();
  expect(screen.getByRole('region', { name: 'Box 1, 2 Portionen' })).toBeTruthy();
});
