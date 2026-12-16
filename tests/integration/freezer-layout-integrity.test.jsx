import { fillCookingCompletion } from '../cookingCompletion.jsx';
import { describe, expect, test } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderApp, click, state, mealCard, buttonIn } from '../helpers.jsx';
import { createFreezerLayout } from '../../src/features/freezer/freezerLayoutRules.js';

const emptyRecipe = box => ({ id: 'm1', name: 'Test Suppe', portions: 0, small: 0,
  date: '2026-01-01', location: 'Großer Gefrierschrank', box, ingredients: [], recipeText: 'Test recipe' });

describe('FREEZER-01: local assignment integrity', () => {
  test('refuses to refill an empty recipe whose compartment was removed', () => {
    renderApp({ freezerMeals: [emptyRecipe('freezer-box:removed')], freezerLayouts: [] }, 'Gefrierschrank');
    const before = state();
    click(buttonIn(mealCard('Test Suppe'), 'Details'));
    click(buttonIn(mealCard('Test Suppe'), 'Neu gekocht'));
    fillCookingCompletion('3', '1');
    expect(state()).toEqual(before);
    expect(screen.getByText('Die ausgewählte Box existiert nicht mehr. Bitte erneut zuordnen oder die Zuordnung aufheben.')).toBeTruthy();
  });

  test('refills a recipe after confirming its existing compartment', () => {
    const layout = createFreezerLayout({ name: 'Testtruhe', levels: 1, rows: 1, columns: 1 });
    const box = layout.compartments[0].id;
    renderApp({ freezerMeals: [emptyRecipe(box)], freezerLayouts: [layout] }, 'Gefrierschrank');
    const before = state();
    click(buttonIn(mealCard('Test Suppe'), 'Details'));
    click(buttonIn(mealCard('Test Suppe'), 'Neu gekocht'));
    fillCookingCompletion('3', '1');
    const dialog = within(screen.getByRole('dialog', { name: 'Gefrierschrank auswählen' }));
    const confirm = dialog.getByRole('button', { name: 'Einfrieren bestätigen' });
    expect(confirm.disabled).toBe(true);
    expect(state()).toEqual(before);
    click(dialog.getByRole('button', { name: `Fach auswählen: ${layout.compartments[0].name}` }));
    expect(confirm.disabled).toBe(false);
    click(confirm);
    expect(state().freezerMeals[0]).toMatchObject({ portions: 4, small: 1, location: layout.name, box, recipeText: 'Test recipe' });
  });

  test('preserves the existing legacy free-text refill workflow', () => {
    renderApp({ freezerMeals: [emptyRecipe('Alte Box')], freezerLayouts: [] }, 'Gefrierschrank');
    click(buttonIn(mealCard('Test Suppe'), 'Details'));
    click(buttonIn(mealCard('Test Suppe'), 'Neu gekocht'));
    fillCookingCompletion('2', '1');
    expect(state().freezerMeals[0]).toMatchObject({ portions: 3, small: 1, box: 'Alte Box' });
  });
});
