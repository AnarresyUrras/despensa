import { afterEach, describe, test, expect } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { renderApp, click, state } from '../helpers.jsx';
import { createFreezerLayout, setFreezerCompartmentEnabled } from '../../src/features/freezer/freezerLayoutRules.js';

function fixture() {
  const full = createFreezerLayout({ name: 'Testtruhe', levels: 1, rows: 1, columns: 3 });
  const layout = setFreezerCompartmentEnabled(full, { level: 0, row: 0, column: 1 }, false, []);
  const meal = { id: 'm1', name: 'Test Suppe', portions: 3, small: 1,
    date: '2026-01-01', location: 'Alte Truhe', box: 'Alte Box', recipeText: 'Fictional recipe' };
  renderApp({ freezerLayouts: [layout], freezerMeals: [meal] }, 'Gefrierschrank');
  click(screen.getByRole('button', { name: 'Lagerorte' }));
  const tile = within(screen.getByRole('region', { name: 'Nicht zugeordnet' }))
    .getByRole('button', { name: /Test Suppe zuordnen/ });
  const target = screen.getByRole('region', { name: 'Box 3, 0 Portionen' });
  return { layout, meal, tile, target };
}

const originalHitTest = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
afterEach(() => {
  if (originalHitTest) Object.defineProperty(document, 'elementFromPoint', originalHitTest);
  else delete document.elementFromPoint;
});

function pointer(target, type, x, y, pointerId = 1) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
  Object.defineProperties(event, { pointerId: { value: pointerId }, isPrimary: { value: true } });
  fireEvent(target, event);
}

function drag(tile, target) {
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => target });
  pointer(tile, 'pointerdown', 20, 200);
  pointer(document, 'pointermove', 30, 100);
  pointer(document, 'pointerup', 30, 100);
}

const form = () => within(screen.getByRole('form', { name: 'Gericht verschieben' }));

describe('FREEZER-02: drag unassigned portions into existing compartments', () => {
  test('drop preselects the destination and saves only after confirmation', () => {
    const { layout, tile, target } = fixture();
    const before = state().freezerMeals[0];
    expect(tile.draggable).toBe(false);
    drag(tile, target);
    expect(form().getByRole('button', { name: 'Box auswählen: Box 3' }).getAttribute('aria-pressed')).toBe('true');
    expect(state().freezerMeals).toEqual([before]);
    click(form().getByRole('button', { name: 'Speichern' }));
    expect(state().freezerMeals).toEqual([{ ...before, location: layout.name, box: layout.compartments[1].id }]);
  });

  test('allows partial assignment without duplicating recipes', () => {
    const { layout, tile, target } = fixture();
    const before = state().freezerMeals[0];
    drag(tile, target);
    click(form().getByRole('button', { name: 'S-Portionen verringern' }));
    click(form().getByRole('button', { name: 'Speichern' }));
    expect(state().freezerMeals).toEqual([{ ...before, portionLocations: [
      { location: before.location, box: before.box, medium: 0, small: 1 },
      { location: layout.name, box: layout.compartments[1].id, medium: 2, small: 0 }
    ] }]);
    expect(within(screen.getByRole('region', { name: 'Nicht zugeordnet' })).getByRole('button', { name: /Test Suppe.*1 Portionen/ })).toBeTruthy();
  });

  test('ignores inactive positions and external drag events', () => {
    const { tile, target } = fixture();
    const before = state().freezerMeals;
    const gap = target.previousElementSibling;
    expect(gap.getAttribute('aria-hidden')).toBe('true');
    drag(tile, gap);
    pointer(document, 'pointerup', 30, 100);
    expect(screen.queryByRole('form', { name: 'Gericht verschieben' })).toBeNull();
    expect(state().freezerMeals).toEqual(before);
  });

  test('a click-sized pointer movement does not start a transfer', () => {
    const { tile, target } = fixture();
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => target });
    pointer(tile, 'pointerdown', 20, 200);
    pointer(document, 'pointermove', 22, 201);
    pointer(document, 'pointerup', 22, 201);
    expect(screen.queryByRole('form', { name: 'Gericht verschieben' })).toBeNull();
  });

  test('pointer cancellation clears the target and preserves inventory', () => {
    const { tile, target } = fixture();
    const before = state().freezerMeals;
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => target });
    pointer(tile, 'pointerdown', 20, 200);
    pointer(document, 'pointermove', 30, 100);
    pointer(document, 'pointercancel', 30, 100);
    pointer(document, 'pointerup', 30, 100);
    expect(screen.queryByRole('form', { name: 'Gericht verschieben' })).toBeNull();
    expect(state().freezerMeals).toEqual(before);
  });

  test('cancel leaves the record unchanged and click remains available', () => {
    const { tile, target } = fixture();
    const before = state().freezerMeals;
    drag(tile, target);
    click(form().getByRole('button', { name: 'Abbrechen' }));
    expect(state().freezerMeals).toEqual(before);
    click(within(screen.getByRole('region', { name: 'Nicht zugeordnet' })).getByRole('button', { name: /Test Suppe zuordnen/ }));
    expect(form().getByRole('button', { name: 'Speichern' }).disabled).toBe(true);
  });
});
