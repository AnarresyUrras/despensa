import { expect, test } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '../../src/App.jsx';
import { KEY, renderApp, state } from '../helpers.jsx';

const ingredient = { name: 'Rinderhack oder gemischtes Hackfleisch', qty: 500, unit: 'g' };
const meal = { id: 'm1', name: 'Nudelsoße', portions: 0, ingredients: [], recipeIngredients: [ingredient] };
const stock = [{ id: 's1', name: 'Gemischtes Hackfleisch', location: 'Kühlschrank', closed: 1, opened: 0,
  min: 0, unit: 'Packungen', packSize: 500, packUnit: 'g' }];
const cook = { slot: 1, mealId: meal.id };
const shortageButton = () => screen.getByRole('button', { name: 'Fehlende Zutaten (1)' });
const chooseStock = () => fireEvent.click(screen.getByRole('button', { name: /Aus Vorrat auswählen.*Nudelsoße/ }));
const selectStock = id => fireEvent.change(screen.getByRole('combobox', { name: 'Vorratsprodukt' }), { target: { value: id } });

test('links a differently named pantry item directly from the shortage and survives reload', async () => {
  const app = renderApp({ freezerMeals: [meal], stock, cooks: [cook], shopping: [], freezerLog: [] });
  fireEvent.click(shortageButton());
  chooseStock();
  expect(screen.getByRole('option', { name: /Gemischtes Hackfleisch.*Kühlschrank.*500 g/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Zuordnung speichern' }).disabled).toBe(true);
  selectStock('s1');
  expect(state().freezerMeals[0].recipeIngredients[0]).not.toHaveProperty('stockId');
  fireEvent.click(screen.getByRole('button', { name: 'Zuordnung speichern' }));

  await waitFor(() => expect(screen.queryByRole('button', { name: /Fehlende Zutaten/ })).toBeNull());
  const saved = state();
  expect(saved.freezerMeals[0].recipeIngredients[0]).toMatchObject({ ...ingredient, stockId: 's1' });
  expect(saved.stock[0].closed).toBe(1);
  expect(saved.shopping).toHaveLength(0);
  expect(saved.freezerLog).toHaveLength(0);
  app.unmount();
  saved.stock[0].name = 'Hackfleisch für Soße';
  localStorage.setItem(KEY, JSON.stringify(saved));
  render(<App/>);
  const card = within(screen.getByRole('article', { name: 'Kochen 1' }));
  expect(card.getByText('Alle Zutaten vorhanden')).toBeTruthy();
  fireEvent.click(card.getByRole('button', { name: 'Zutaten und Vorrat' }));
  expect(card.getByText('Vorrat: 500 g')).toBeTruthy();
});

test('cancelling an assignment leaves the recipe and inventory unchanged', () => {
  renderApp({ freezerMeals: [meal], stock, cooks: [cook], shopping: [] });
  fireEvent.click(shortageButton());
  chooseStock();
  selectStock('s1');
  fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
  expect(screen.queryByRole('combobox', { name: 'Vorratsprodukt' })).toBeNull();
  expect(shortageButton()).toBeTruthy();
  expect(state().freezerMeals[0].recipeIngredients[0]).not.toHaveProperty('stockId');
  expect(state().stock[0].closed).toBe(1);
});
