import { describe, test, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderApp, click, state } from '../helpers.jsx';
import { createFreezerLayout, setFreezerCompartmentEnabled, freezerLevelCells } from '../../src/features/freezer/freezerLayoutRules.js';

const fixture = () => createFreezerLayout({ name: 'Testtruhe', levels: 2, rows: 1, columns: 3 });
const openLayout = () => click(screen.getByRole('button', { name: 'Lagerorte' }));
const edit = () => click(screen.getByRole('button', { name: 'Konfiguration bearbeiten' }));
const save = () => click(screen.getByRole('button', { name: 'Speichern' }));
const remove = () => click(screen.getByRole('button', { name: 'Box 1.2 entfernen' }));
const add = () => click(screen.getByRole('button', { name: 'Box 1.2 hinzufügen' }));

describe('FREEZER-02: sparse layout editor and selection', () => {
  test('removes a middle box without shifting its neighbours and preserves other levels', () => {
    const layout = fixture();
    renderApp({ freezerLayouts: [layout], freezerMeals: [] }, 'Gefrierschrank');
    openLayout();
    edit();
    remove();
    expect(screen.queryByLabelText('Box 1.2 – Name')).toBeNull();
    expect(screen.getByRole('button', { name: 'Box 1.2 hinzufügen' }).type).toBe('button');
    save();
    const saved = state().freezerLayouts[0];
    expect(saved.compartments).toEqual(layout.compartments.filter(box => box.id !== layout.compartments[1].id));
    expect(freezerLevelCells(saved, 0).map(cell => cell.compartment?.id ?? null)).toEqual([
      layout.compartments[0].id, null, layout.compartments[2].id
    ]);
    expect(screen.queryByRole('region', { name: 'Box 2, 0 Portionen' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Box 3, 0 Portionen' }).previousElementSibling.getAttribute('aria-hidden')).toBe('true');
    click(screen.getByRole('button', { name: 'Untere Ebene' }));
    expect(screen.getByRole('region', { name: 'Box 5, 0 Portionen' })).toBeTruthy();
    edit();
    add();
    save();
    const restored = state().freezerLayouts[0];
    expect(restored.compartments).toHaveLength(6);
    expect(restored.compartments[1].id).not.toBe(layout.compartments[1].id);
  });

  test('refuses removal of occupied boxes and cancelling does not persist changes', () => {
    const layout = fixture();
    const meal = { id: 'm1', name: 'Test Suppe', portions: 3, small: 1, date: '2026-01-01', location: layout.name, box: layout.compartments[1].id };
    renderApp({ freezerLayouts: [layout], freezerMeals: [meal] }, 'Gefrierschrank');
    const before = state();
    openLayout();
    edit();
    remove();
    expect(screen.getByRole('alert').textContent).toContain('belegt');
    expect(screen.getByLabelText('Box 1.2 – Name')).toBeTruthy();
    click(screen.getByRole('button', { name: 'Box 1.1 entfernen' }));
    click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(state().freezerLayouts).toEqual(before.freezerLayouts);
    expect(state().freezerMeals).toEqual(before.freezerMeals);
  });

  test('location picker excludes gaps and keeps other destinations available', () => {
    const layout = setFreezerCompartmentEnabled(fixture(), { level: 0, row: 0, column: 1 }, false, []);
    renderApp({ freezerLayouts: [layout], freezerMeals: [] }, 'Gefrierschrank');
    click(screen.getByRole('button', { name: 'Zubereitung erfassen' }));
    const picker = within(screen.getByRole('region', { name: 'Lagerbox auswählen' }));
    expect(picker.queryByRole('button', { name: 'Box auswählen: Box 2' })).toBeNull();
    expect(picker.getByRole('button', { name: 'Box auswählen: Box 3' }).previousElementSibling.getAttribute('aria-hidden')).toBe('true');
    click(picker.getByRole('button', { name: 'Untere Ebene' }));
    expect(picker.getAllByRole('button', { name: /^Box auswählen:/ })).toHaveLength(3);
  });

  test('a completely empty level offers no destinations', () => {
    const layout = fixture();
    const sparse = layout.compartments.filter(box => box.level === 0).reduce((current, position) =>
      setFreezerCompartmentEnabled(current, position, false, []), layout);
    renderApp({ freezerLayouts: [sparse], freezerMeals: [] }, 'Gefrierschrank');
    click(screen.getByRole('button', { name: 'Zubereitung erfassen' }));
    const picker = within(screen.getByRole('region', { name: 'Lagerbox auswählen' }));
    expect(picker.getByText('Keine Boxen auf dieser Ebene.')).toBeTruthy();
    expect(picker.queryAllByRole('button', { name: /^Box auswählen:/ })).toHaveLength(0);
  });
});
