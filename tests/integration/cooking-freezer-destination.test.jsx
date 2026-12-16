import { cookingCompletion, fillCookingCompletion } from '../cookingCompletion.jsx';
import { expect, test } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { answerPrompts, renderApp, state } from '../helpers.jsx';

const meal = { id: 'm1', name: 'Fictional rice', date: '2026-01-01', portions: 2, small: 0,
  location: 'Large freezer', box: 'freezer-box:a', recipeServings: 4, recipeSteps: ['Cook rice'],
  recipeIngredients: [{ name: 'Reis', qty: 1000, unit: 'g' }] };
const layouts = [
  { id: 'freezer-layout:a', name: 'Large freezer', preferred: true, levels: 1, rows: 1, columns: 1,
    compartments: [{ id: 'freezer-box:a', name: 'Box 1', level: 0, row: 0, column: 0 }] },
  { id: 'freezer-layout:b', name: 'Small freezer', preferred: false, initialFreezing: true, levels: 1, rows: 1, columns: 1,
    compartments: [{ id: 'freezer-box:b', name: 'Box 1', level: 0, row: 0, column: 0 }] }
];
const button = name => screen.getByRole('button', { name, exact: true });
const dialog = () => within(screen.getByRole('dialog', { name: 'Gefrierschrank auswählen' }));

function setup() {
  renderApp({ freezerMeals: [meal], freezerLayouts: layouts,
    stock: [{ id: 's1', name: 'Reis', location: 'Schrank 1', closed: 3, opened: 0, packSize: 500, packUnit: 'g', unit: 'Packungen' }],
    cooks: [{ id: 'cook:1', slot: 1, mealId: meal.id, instanceId: 'fictional' }] }, 'Übersicht');
}

test('BUG-149: cancel destination without writes, then freeze in a different freezer explicitly', () => {
  setup();
  const before = state();
  fireEvent.click(within(screen.getByRole('article', { name: 'Kochen 1' })).getByRole('button', { name: 'Kochmodus starten' }));
  fireEvent.click(button('Zutaten'));
  fireEvent.click(button('Portion reduzieren'));
  fireEvent.click(button('Portion reduzieren'));
  fireEvent.click(button('Kochmodus verlassen'));

  const prompts = answerPrompts();
  fireEvent.click(button('Gekocht'));
  expect(cookingCompletion().getByRole('spinbutton', { name: /Gekochte Portionen insgesamt/ }).value).toBe('2');
  fillCookingCompletion(1, 1, 2);
  expect(dialog().getByRole('button', { name: 'Large freezer' }).getAttribute('aria-pressed')).toBe('false');
  expect(dialog().getByRole('button', { name: 'Small freezer' }).getAttribute('aria-pressed')).toBe('true');
  expect(state()).toEqual(before);
  fireEvent.click(dialog().getByRole('button', { name: 'Small freezer' }));
  expect(state()).toEqual(before);
  fireEvent.click(dialog().getByRole('button', { name: 'Abbrechen' }));
  expect(screen.queryByRole('dialog', { name: 'Gefrierschrank auswählen' })).toBeNull();
  expect(state()).toEqual(before);

  fireEvent.click(button('Gekocht'));
  expect(cookingCompletion().getByRole('spinbutton', { name: /Gekochte Portionen insgesamt/ }).value).toBe('2');
  fillCookingCompletion(1, 1, 2);
  expect(prompts).not.toHaveBeenCalled();
  fireEvent.click(dialog().getByRole('button', { name: 'Small freezer' }));
  const confirm = dialog().getByRole('button', { name: 'Einfrieren bestätigen' });
  expect(confirm.disabled).toBe(true);
  fireEvent.click(dialog().getByRole('button', { name: 'Fach auswählen: Box 1' }));
  expect(confirm.disabled).toBe(false);
  fireEvent.click(dialog().getByRole('button', { name: 'Large freezer' }));
  expect(confirm.disabled).toBe(true);
  fireEvent.click(dialog().getByRole('button', { name: 'Small freezer' }));
  fireEvent.click(dialog().getByRole('button', { name: 'Fach auswählen: Box 1' }));
  fireEvent.click(confirm);
  expect(screen.queryByRole('dialog', { name: 'Gefrierschrank auswählen' })).toBeNull();
  expect(state().cooks).toEqual([]);
  expect(state().stock[0].closed).toBe(2);
  expect(state().freezerMeals[0]).toMatchObject({
    portions: 4, small: 1, location: 'Large freezer', box: 'freezer-box:a',
    recipeServings: 4, recipeIngredients: meal.recipeIngredients,
    portionLocations: [
      { location: 'Large freezer', box: 'freezer-box:a', medium: 2, small: 0 },
      { location: 'Small freezer', box: 'freezer-box:b', medium: 1, small: 1 }
    ]
  });
  expect(state().freezerLog.filter(entry => entry.scope === 'freezer')).toEqual([
    expect.objectContaining({ location: 'Small freezer', qty: 2, type: 'in' })
  ]);
});

test('BUG-149: completing without frozen portions does not require a destination', () => {
  setup();
  const prompts = answerPrompts();
  fireEvent.click(button('Gekocht'));
  fillCookingCompletion(0, 0, 2);
  expect(prompts).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog', { name: 'Gefrierschrank auswählen' })).toBeNull();
  expect(state().cooks).toEqual([]);
  expect(state().stock[0].closed).toBe(2);
  expect(state().freezerMeals[0].portions).toBe(2);
  expect(state().freezerLog.filter(entry => entry.scope === 'freezer')).toEqual([]);
});
