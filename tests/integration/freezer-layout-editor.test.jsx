import { describe, test, expect, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderApp, click, type, state } from '../helpers.jsx';
import { createFreezerLayout } from '../../src/features/freezer/freezerLayoutRules.js';

const openLayout = () => click(screen.getByRole('button', { name: 'Lagerorte' }));
const save = () => click(screen.getByRole('button', { name: 'Speichern' }));
const fixtureLayout = () => createFreezerLayout({ name: 'Testtruhe', levels: 2, rows: 3, columns: 1 });
const fixtureMeal = box => ({ id: 'm1', name: 'Test Suppe', portions: 3, small: 1,
  date: '2026-01-01', location: 'Großer Gefrierschrank', box });

describe('FREEZER-01: layout editor and visual inventory', () => {
  test('creates a configurable layout, persists names and supports multiple freezers', () => {
    renderApp({}, 'Gefrierschrank');
    openLayout();
    click(screen.getByRole('button', { name: 'Gefrierschrank hinzufügen' }));
    type(screen.getByLabelText('Name des Gefrierschranks'), 'Testtruhe');
    click(screen.getByRole('button', { name: 'Ebenen erhöhen' }));
    click(screen.getByRole('button', { name: 'Reihen erhöhen' }));
    click(screen.getByRole('button', { name: 'Reihen erhöhen' }));
    click(screen.getByRole('button', { name: 'Spalten erhöhen' }));
    click(screen.getByRole('button', { name: 'Spalten verringern' }));
    expect(screen.getByRole('button', { name: 'Spalten verringern' }).disabled).toBe(true);
    type(screen.getByLabelText('Box 1.1 – Name'), 'Suppen');
    save();
    const [layout] = state().freezerLayouts;
    expect(layout).toMatchObject({ name: 'Testtruhe', levels: 2, rows: 3, columns: 1 });
    expect(layout.compartments).toHaveLength(6);
    expect(layout.compartments[0].name).toBe('Suppen');
    click(screen.getByRole('button', { name: 'Gefrierschrank hinzufügen' }));
    type(screen.getByLabelText('Name des Gefrierschranks'), 'Kleine Truhe');
    save();
    expect(state().freezerLayouts).toHaveLength(2);
    expect(state().freezerLayouts[0]).toEqual(layout);
  });

  test('switches levels, finds food on a different level and shows M/S portions', () => {
    const layout = fixtureLayout();
    renderApp({ freezerLayouts: [layout], freezerMeals: [fixtureMeal(layout.compartments[3].id)] }, 'Gefrierschrank');
    openLayout();
    type(screen.getByPlaceholderText('Gericht suchen…'), 'suppe');
    expect(screen.getByRole('button', { name: 'Untere Ebene (1 Treffer)' })).toBeTruthy();
    click(screen.getByRole('button', { name: 'Untere Ebene (1 Treffer)' }));
    const box = screen.getByRole('region', { name: 'Box 4, 3 Portionen, Treffer' });
    const tile = within(box).getByRole('button', { name: 'Test Suppe zuordnen / verschieben, 3 Portionen (2 M, 1 S)' });
    expect(within(tile).getByText('Test Suppe')).toBeTruthy();
    expect(within(tile).getByText('3 P.')).toBeTruthy();
    expect(box.getAttribute('data-match')).toBe('true');
    expect(box.getAttribute('data-freezer-drop-box')).toBe(layout.compartments[3].id);
    expect(within(screen.getByRole('region', { name: 'Box 5, 0 Portionen' })).getByText('Leer')).toBeTruthy();
  });

  test('orders the freezer tabs and opens the only occupied level by default', () => {
    const layout = fixtureLayout();
    renderApp({ freezerLayouts: [layout], freezerMeals: [fixtureMeal(layout.compartments[3].id)] }, 'Gefrierschrank');
    const stock = screen.getByRole('button', { name: 'Bestand' });
    const tabs = Array.from(stock.parentElement.querySelectorAll('button'));
    expect(tabs.map(button => button.textContent.trim())).toEqual(['Bestand', 'Lagerorte', 'Bewegungen (0)']);
    openLayout();
    const freezer = screen.getByRole('region', { name: layout.name });
    expect(within(freezer).getByRole('button', { name: 'Untere Ebene' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(freezer).getByRole('button', { name: /Test Suppe zuordnen/ })).toBeTruthy();
    click(within(freezer).getByRole('button', { name: 'Obere Ebene' }));
    type(screen.getByPlaceholderText('Gericht suchen…'), 'suppe');
    expect(within(freezer).getByRole('button', { name: 'Obere Ebene (0 Treffer)' }).getAttribute('aria-pressed')).toBe('true');
  });

  test('explains and saves a single preferred freezer, while cancel leaves it unchanged', () => {
    const first = { ...fixtureLayout(), preferred: true };
    const second = createFreezerLayout({ name: 'Kleine Truhe', levels: 1, rows: 1, columns: 1 });
    renderApp({ freezerLayouts: [first, second], freezerMeals: [] }, 'Gefrierschrank');
    openLayout();
    const openEditor = () => click(within(screen.getByRole('region', { name: second.name })).getByRole('button', { name: 'Konfiguration bearbeiten' }));
    openEditor();
    const help = screen.getByRole('button', { name: 'Was bedeutet bevorzugter Gefrierschrank?' });
    click(help);
    expect(screen.getByRole('region', { name: 'Bevorzugter Gefrierschrank – Erklärung' }).textContent).toContain('geplanter Mahlzeiten');
    click(screen.getByRole('button', { name: 'Schließen' }));
    const preference = () => screen.getByRole('checkbox', { name: 'Bevorzugter Gefrierschrank' });
    click(preference());
    click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(state().freezerLayouts.filter(layout => layout.preferred).map(layout => layout.id)).toEqual([first.id]);
    openEditor();
    click(preference());
    save();
    expect(state().freezerLayouts.filter(layout => layout.preferred).map(layout => layout.id)).toEqual([second.id]);
    openEditor();
    expect(preference().checked).toBe(true);
    click(preference());
    save();
    expect(state().freezerLayouts.some(layout => layout.preferred)).toBe(false);
  });

  test('keeps unassigned legacy meals visible and leaves their records unchanged', () => {
    const layout = fixtureLayout();
    renderApp({ freezerLayouts: [layout], freezerMeals: [fixtureMeal('Box 1')] }, 'Gefrierschrank');
    openLayout();
    const unassigned = screen.getByRole('region', { name: 'Nicht zugeordnet' });
    expect(within(unassigned).getByRole('button', { name: /Test Suppe zuordnen/ })).toBeTruthy();
    expect(state().freezerMeals[0].box).toBe('Box 1');
    click(screen.getByRole('button', { name: 'Konfiguration bearbeiten' }));
    type(screen.getByLabelText('Name des Gefrierschranks'), 'Other name');
    click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(state().freezerLayouts[0]).toEqual(layout);
  });

  test('explains why an occupied freezer cannot be deleted', () => {
    const layout = fixtureLayout();
    const other = createFreezerLayout({ name: 'Leere Truhe', levels: 1, rows: 1, columns: 1 });
    renderApp({ freezerLayouts: [layout, other], freezerMeals: [fixtureMeal(layout.compartments[3].id)] }, 'Gefrierschrank');
    const before = state();
    openLayout();
    const freezer = screen.getByRole('region', { name: layout.name });
    const button = within(freezer).getByRole('button', { name: 'Gefrierschrank löschen' });
    click(button);
    const feedback = within(freezer).getByRole('alert');
    expect(feedback.textContent).toBe('Bitte verschiebe zuerst die eingefrorenen Gerichte in einen anderen Gefrierschrank.');
    expect(button.nextElementSibling).toBe(feedback);
    expect(within(screen.getByRole('region', { name: other.name })).queryByRole('alert')).toBeNull();
    expect(screen.getAllByText(feedback.textContent)).toHaveLength(1);
    click(button);
    expect(within(freezer).getByRole('alert')).toBe(feedback);
    expect(state().freezerLayouts).toEqual(before.freezerLayouts);
    expect(state().freezerMeals).toEqual(before.freezerMeals);
  });


  test('groups accessible freezer actions with the summary and disables them while editing', () => {
    const layout = fixtureLayout();
    renderApp({ freezerLayouts: [layout], freezerMeals: [] }, 'Gefrierschrank');
    openLayout();
    const freezer = screen.getByRole('region', { name: layout.name });
    const edit = within(freezer).getByRole('button', { name: 'Konfiguration bearbeiten' });
    const remove = within(freezer).getByRole('button', { name: 'Gefrierschrank löschen' });
    const header = edit.closest('.freezer-location-header');
    expect(header).not.toBeNull();
    expect(header.contains(within(freezer).getByRole('heading', { name: layout.name }))).toBe(true);
    expect(header.contains(remove)).toBe(true);
    expect(edit.querySelector('svg').getAttribute('aria-hidden')).toBe('true');
    expect(remove.querySelector('svg').getAttribute('aria-hidden')).toBe('true');
    expect(remove.classList.contains('freezer-location-delete')).toBe(true);
    click(edit);
    expect(edit.disabled).toBe(true);
    expect(remove.disabled).toBe(true);
    click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(state().freezerLayouts).toEqual([layout]);
  });

  test('retains the confirmation and preserves an empty freezer when deletion is cancelled', () => {
    const layout = fixtureLayout();
    renderApp({ freezerLayouts: [layout], freezerMeals: [] }, 'Gefrierschrank');
    openLayout();
    const before = state();
    const confirmation = vi.spyOn(window, 'confirm').mockReturnValue(false);
    try {
      click(within(screen.getByRole('region', { name: layout.name })).getByRole('button', { name: 'Gefrierschrank löschen' }));
      expect(confirmation).toHaveBeenCalledWith(`„${layout.name}“ löschen?`);
      expect(state().freezerLayouts).toEqual(before.freezerLayouts);
      expect(state().freezerMeals).toEqual(before.freezerMeals);
    } finally {
      confirmation.mockRestore();
    }
  });
  test('allows deleting a freezer containing only an empty recipe', () => {
    const layout = fixtureLayout();
    const meal = { ...fixtureMeal(layout.compartments[0].id), portions: 0, small: 0 };
    renderApp({ freezerLayouts: [layout], freezerMeals: [meal] }, 'Gefrierschrank');
    const before = state().freezerMeals;
    openLayout();
    click(screen.getByRole('button', { name: 'Gefrierschrank löschen' }));
    expect(state().freezerLayouts).toEqual([]);
    expect(state().freezerMeals).toEqual(before);
  });

  test('preserves compartment identity on rename and refuses to shrink occupied levels', () => {
    const layout = fixtureLayout();
    renderApp({ freezerLayouts: [layout], freezerMeals: [fixtureMeal(layout.compartments[3].id)] }, 'Gefrierschrank');
    openLayout();
    click(screen.getByRole('button', { name: 'Konfiguration bearbeiten' }));
    click(screen.getByRole('button', { name: 'Ebenen verringern' }));
    expect(screen.getByRole('alert').textContent).toContain('belegt');
    click(within(screen.getByRole('group', { name: 'Vorschau – Ebene' })).getByRole('button', { name: 'Untere Ebene' }));
    type(screen.getByLabelText('Box 1.1 – Name'), 'Suppen');
    save();
    expect(state().freezerLayouts[0].levels).toBe(2);
    expect(state().freezerLayouts[0].compartments[3]).toMatchObject({ id: layout.compartments[3].id, name: 'Suppen' });
    expect(state().freezerMeals[0]).toMatchObject(fixtureMeal(layout.compartments[3].id));
  });
});
