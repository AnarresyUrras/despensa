import { expect, test } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '../../src/App.jsx';
import { KEY, renderApp, state } from '../helpers.jsx';

const ingredient = { name: 'Rinderhack oder gemischtes Hackfleisch', qty: 500, unit: 'g' };
const meal = { id: 'm1', name: 'Nudelsoße', date: '2026-01-01', portions: 0, ingredients: [], recipeIngredients: [ingredient] };
const stock = [{ id: 's1', name: 'Gemischtes Hackfleisch', location: 'Kühlschrank', closed: 1, opened: 0,
  min: 0, unit: 'Packungen', packSize: 500, packUnit: 'g' }];
const cook = { slot: 1, mealId: meal.id };
const shortageButton = () => screen.getByRole('button', { name: 'Zutaten und Vorrat' });
const chooseStock = () => fireEvent.click(screen.getByRole('button', { name: /Aus Vorrat auswählen.*Nudelsoße/ }));
const selectHit = name => fireEvent.click(screen.getByRole('radio', { name }));

test('links a differently named pantry item directly from the shortage and survives reload', async () => {
  const app = renderApp({ freezerMeals: [meal], stock, cooks: [cook], shopping: [], freezerLog: [] });
  fireEvent.click(shortageButton());
  chooseStock();
  expect(screen.queryByRole('combobox', { name: 'Vorratsprodukt' })).toBeNull();
  const hit = screen.getByRole('radio', { name: /Gemischtes Hackfleisch.*Kühlschrank.*500 g/ });
  expect(hit.checked).toBe(false);
  expect(screen.getByRole('button', { name: 'Für dieses Rezept verwenden' }).disabled).toBe(true);
  selectHit(/Gemischtes Hackfleisch/);
  expect(hit.checked).toBe(true);
  expect(state().freezerMeals[0].recipeIngredients[0]).not.toHaveProperty('stockId');
  fireEvent.click(screen.getByRole('button', { name: 'Für dieses Rezept verwenden' }));

  await waitFor(() => expect(screen.getByText('Alle Zutaten vorhanden')).toBeTruthy());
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
  selectHit(/Gemischtes Hackfleisch/);
  fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
  expect(screen.queryByRole('group', { name: 'Passende Produkte' })).toBeNull();
  expect(shortageButton()).toBeTruthy();
  expect(state().freezerMeals[0].recipeIngredients[0]).not.toHaveProperty('stockId');
  expect(state().stock[0].closed).toBe(1);
});

test('searches ordinary pantry and freezer stock, but does not offer a cooked TK portion as an ingredient', async () => {
  const planned = { ...meal, name: 'Nudelsoße', recipeIngredients: [{ name: 'Grüne Erbsen', qty: 400, unit: 'g' }] };
  const freezerItem = { ...stock[0], id: 'frozen-peas', name: 'Erbsen', location: 'Gefrierschrank', packSize: 400 };
  const cupboardItem = { ...stock[0], id: 'canned-peas', name: 'Erbsen', location: 'Schrank 1', packSize: 250 };
  const cooked = { ...meal, id: 'cooked-meal', name: 'Erbsen-Eintopf', portions: 3, location: 'Großer Gefrierschrank' };
  renderApp({ freezerMeals: [planned, cooked], stock: [freezerItem, cupboardItem], cooks: [cook], shopping: [] });
  fireEvent.click(shortageButton());
  chooseStock();
  const hits = within(screen.getByRole('group', { name: 'Passende Produkte' }));
  expect(hits.getByRole('group', { name: 'Vorrat' }).textContent).toContain('Schrank 1');
  expect(hits.getByRole('group', { name: 'TK' }).textContent).toContain('Gefrierschrank');
  expect(hits.queryByRole('radio', { name: /Erbsen-Eintopf/ })).toBeNull();

  const search = screen.getByRole('searchbox', { name: 'Vorrat und TK durchsuchen' });
  fireEvent.change(search, { target: { value: 'nichts vorhanden' } });
  expect(screen.getByText('Keine Produkte gefunden.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Für dieses Rezept verwenden' }).disabled).toBe(true);
  fireEvent.change(search, { target: { value: 'TK erbsen' } });
  const filtered = within(screen.getByRole('group', { name: 'Passende Produkte' }));
  expect(filtered.queryByRole('radio', { name: /Schrank 1/ })).toBeNull();
  expect(filtered.getByRole('radio', { name: /Erbsen.*Gefrierschrank.*400 g/ })).toBeTruthy();
  selectHit(/Erbsen.*Gefrierschrank/);
  fireEvent.click(screen.getByRole('button', { name: 'Für dieses Rezept verwenden' }));
  await screen.findByText('Alle Zutaten vorhanden');
  expect(state().freezerMeals.find(item => item.id === planned.id).recipeIngredients[0].stockId).toBe('frozen-peas');
  expect(state().stock.find(item => item.id === freezerItem.id).closed).toBe(1);
  expect(state().freezerMeals.find(item => item.id === cooked.id).portions).toBe(3);
});

test('keeps long result sets compact and does not save a selection hidden by a new query', () => {
  const alternatives = Array.from({ length: 10 }, (_, n) => ({
    ...stock[0], id: `variant-${n + 1}`, name: `Hackfleisch Sorte ${n + 1}`
  })).reverse();
  renderApp({ freezerMeals: [meal], stock: alternatives, cooks: [cook], shopping: [] });
  fireEvent.click(shortageButton());
  chooseStock();
  expect(screen.getAllByRole('radio').map(radio => radio.value)).toEqual(['variant-1','variant-2','variant-3','variant-4']);
  fireEvent.click(screen.getByRole('button', { name: 'Weitere Treffer anzeigen (6)' }));
  expect(screen.getAllByRole('radio').map(radio => radio.value)).toEqual(Array.from({length:10},(_,i)=>'variant-'+(i+1)));
  selectHit(/Hackfleisch Sorte 10/);
  const search = screen.getByRole('searchbox', { name: 'Vorrat und TK durchsuchen' });
  fireEvent.change(search, { target: { value: 'Sorte 2' } });
  expect(screen.getAllByRole('radio')).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Für dieses Rezept verwenden' }).disabled).toBe(true);
  selectHit(/Hackfleisch Sorte 2/);
  expect(screen.getByRole('button', { name: 'Für dieses Rezept verwenden' }).disabled).toBe(false);
  expect(state().freezerMeals[0].recipeIngredients[0]).not.toHaveProperty('stockId');
});
