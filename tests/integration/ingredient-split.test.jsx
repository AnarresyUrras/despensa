import { expect, test } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { fillCookingCompletion, cancelCookingCompletion } from '../cookingCompletion.jsx';
import { renderApp, state } from '../helpers.jsx';
import { planWholePackageConsumption } from '../../src/features/recipes/wholePackageConsumption.js';
import { recipeAvailability } from '../../src/features/recipes/recipeAvailability.js';

const meal = { id: 'm', name: 'Suppe', recipeServings: 2, portions: 0, ingredients: [],
  recipeIngredients: [{ name: 'Gemüse', qty: 800, unit: 'g' }] };
const stock = ['Schrank 1', 'Gefrierschrank'].map((location, i) => ({
  id: 's' + i, location, name: i ? 'Bohnen' : 'Mais', closed: 1, opened: 0,
  min: 0, unit: 'Packungen', packSize: i ? 500 : 300, packUnit: 'g'
}));
const click = name => fireEvent.click(screen.getByRole('button', { name }));

test('combines pantry and frozen packages without consuming them until cooking', async () => {
  renderApp({ freezerMeals: [meal], stock, cooks: [{ id: 'cook:1', slot: 1, mealId: 'm' }], shopping: [] });
  click('Zutaten und Vorrat');
  click(/Aus Vorrat auswählen/);
  expect(screen.getByRole('searchbox').value).toBe('Gemüse');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
  const sources = within(screen.getByRole('group', { name: 'Vorrat und TK durchsuchen' }));
  fireEvent.click(sources.getByRole('button', { name: 'Vorrat' }));
  fireEvent.click(screen.getByRole('radio', { name: /Mais/ }));
  const amount = screen.getByRole('textbox', { name: 'Menge (g)' });
  expect(amount.value).toBe('300');
  fireEvent.change(amount, { target: { value: '600' } });
  expect(screen.getByRole('button', { name: 'Für dieses Rezept verwenden' }).disabled).toBe(true);
  fireEvent.change(amount, { target: { value: '300' } });
  click('Menge übernehmen');
  fireEvent.click(sources.getByRole('button', { name: 'TK' }));
  fireEvent.click(screen.getByRole('radio', { name: /Bohnen/ }));
  click('Für dieses Rezept verwenden');
  await waitFor(() => expect(state().freezerMeals[0].recipeIngredients).toHaveLength(2));
  const saved = state().freezerMeals[0];
  expect(state().stock.map(s => s.closed)).toEqual([1, 1]);
  expect(recipeAvailability([saved], stock).map(r => r.missing)).toEqual([0, 0]);
  expect(planWholePackageConsumption(saved, stock).ingredients.map(i => i.qty)).toEqual([1, 1]);
  expect(planWholePackageConsumption(saved, stock.slice(0, 1)).unresolved).toEqual(['Gemüse']);
  click('Gekocht');
  cancelCookingCompletion();
  expect(state().stock.map(s => s.closed)).toEqual([1, 1]);
  click('Gekocht');
  fillCookingCompletion(0, 0, 2);
  await waitFor(() => expect(state().stock.map(s => s.closed)).toEqual([0, 0]));
  expect(state().cooks).toEqual([]);
});

test('formats measured shopping entries in both lists', () => {
  renderApp({ stock: [], shopping: [
    { id: 'a', name: 'Rinderhackfleisch', qty: 800, unit: 'g', done: false },
    { id: 'b', name: 'Zwiebeln', qty: 2, unit: 'Stk', done: true }
  ] }, 'Einkaufsliste');
  expect(screen.getByText('800 g Rinderhackfleisch')).toBeTruthy();
  expect(screen.getByText('2 Stk. Zwiebeln')).toBeTruthy();
});
