import { describe, expect, test } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { renderExpandedInventoryApp as renderApp, state, mealCard } from '../helpers.jsx';

const meal = {
  id: 'm1', name: 'Fictional soup', date: '2026-01-01', portions: 4, small: 1,
  location: 'Großer Gefrierschrank', recipeText: 'Original notes',
  pdfPath: 'fixture/pdf', photoPath: 'fixture/photo',
  ingredients: [{ stockId: 's1', name: 'Reis', qty: 2 }]
};
const button = name => screen.getByRole('button', { name, exact: true });
const change = (label, value) => fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } });

function edit() {
  renderApp({ freezerMeals: [meal] }, 'Gefrierschrank');
  fireEvent.click(within(mealCard(meal.name)).getByRole('button', { name: `Details: ${meal.name}` }));
  fireEvent.click(within(mealCard(meal.name)).getByTitle('Bearbeiten'));
  fireEvent.click(button('Rezeptdetails bearbeiten'));
}

function addDetails() {
  change('Rezept ergibt (Portionen)', '6');
  fireEvent.click(button('Schritt hinzufügen'));
  change('Schritt 1', 'Cook');
  fireEvent.click(button('Schritt hinzufügen'));
  change('Schritt 2', 'Chop');
  fireEvent.click(button('Schritt 2 nach oben'));
  fireEvent.click(button('Rezeptzutat hinzufügen'));
  change('Rezeptzutat 1', 'Tomatoes');
  change('Menge der Rezeptzutat 1', '500');
  change('Einheit der Rezeptzutat 1', 'g');
}

describe('RECIPE-02: structured recipe editor in demo mode', () => {
  test('saves explicit details, preserves inventory and attachments', () => {
    edit();
    const before = state();
    addDetails();
    fireEvent.click(button('Speichern'));
    const saved = state().freezerMeals[0];
    expect(saved).toMatchObject({ recipeServings: 6, recipeSteps: ['Chop', 'Cook'],
      recipeIngredients: [{ name: 'Tomatoes', qty: 500, unit: 'g' }], portions: 4, small: 1,
      recipeText: meal.recipeText, pdfPath: meal.pdfPath, photoPath: meal.photoPath, ingredients: meal.ingredients });
    expect(state().stock).toEqual(before.stock);
    expect(state().freezerLog).toEqual(before.freezerLog);

  });

  test('cancel leaves the entire persisted record unchanged', () => {
    edit();
    const before = state();
    addDetails();
    fireEvent.click(button('Abbrechen'));
    expect(state()).toEqual(before);
  });

  test('creates an independent recipe with instructions and zero physical portions', async () => {
    renderApp({}, 'Übersicht');
    const before = state();
    fireEvent.click(screen.getAllByRole('button', { name: /Rezept wählen/ })[0]);
    fireEvent.click(button('Neues Rezept'));
    fireEvent.change(screen.getByPlaceholderText('z. B. Linseneintopf'), { target: { value: 'Structured soup' } });
    addDetails();
    fireEvent.click(button('Rezept speichern und wählen'));
    await screen.findByText('Structured soup', { selector: 'b' });
    const saved = state().freezerMeals.find(item => item.name === 'Structured soup');
    expect(saved).toMatchObject({ portions: 0, recipeServings: 6, recipeSteps: ['Chop', 'Cook'],
      recipeIngredients: [{ name: 'Tomatoes', qty: 500, unit: 'g' }], ingredients: [] });
    expect(state().stock).toEqual(before.stock);
    expect(state().freezerLog).toEqual(before.freezerLog);
  });
});
