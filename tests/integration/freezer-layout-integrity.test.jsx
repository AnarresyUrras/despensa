import { describe, expect, test } from 'vitest';
import { screen } from '@testing-library/react';
import { renderApp, click, state, mealCard, buttonIn, answerPrompts } from '../helpers.jsx';
import { createFreezerLayout } from '../../src/features/freezer/freezerLayoutRules.js';

const emptyRecipe = box => ({ id: 'm1', name: 'Test Suppe', portions: 0, small: 0,
  date: '2026-01-01', location: 'Großer Gefrierschrank', box, ingredients: [], recipeText: 'Test recipe' });

describe('FREEZER-01: local assignment integrity', () => {
  test('refuses to refill an empty recipe whose compartment was removed', () => {
    renderApp({ freezerMeals: [emptyRecipe('freezer-box:removed')], freezerLayouts: [] }, 'Gefrierschrank');
    const before = state();
    answerPrompts('3', '1');
    click(buttonIn(mealCard('Test Suppe'), 'Details'));
    click(buttonIn(mealCard('Test Suppe'), 'Neu gekocht'));
    expect(state()).toEqual(before);
    expect(screen.getByText('Die ausgewählte Box existiert nicht mehr. Bitte erneut zuordnen oder die Zuordnung aufheben.')).toBeTruthy();
  });

  test('refills a recipe normally when its compartment still exists', () => {
    const layout = createFreezerLayout({ name: 'Testtruhe', levels: 1, rows: 1, columns: 1 });
    const box = layout.compartments[0].id;
    renderApp({ freezerMeals: [emptyRecipe(box)], freezerLayouts: [layout] }, 'Gefrierschrank');
    answerPrompts('3', '1');
    click(buttonIn(mealCard('Test Suppe'), 'Details'));
    click(buttonIn(mealCard('Test Suppe'), 'Neu gekocht'));
    expect(state().freezerMeals[0]).toMatchObject({ portions: 4, small: 1, box, recipeText: 'Test recipe' });
  });

  test('preserves the existing legacy free-text refill workflow', () => {
    renderApp({ freezerMeals: [emptyRecipe('Alte Box')], freezerLayouts: [] }, 'Gefrierschrank');
    answerPrompts('2', '1');
    click(buttonIn(mealCard('Test Suppe'), 'Details'));
    click(buttonIn(mealCard('Test Suppe'), 'Neu gekocht'));
    expect(state().freezerMeals[0]).toMatchObject({ portions: 3, small: 1, box: 'Alte Box' });
  });
});
