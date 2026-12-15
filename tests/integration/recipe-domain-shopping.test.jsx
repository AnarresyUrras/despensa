import { test, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderApp, state } from '../helpers.jsx';

const meal = { id: 'm1', name: 'Rice meal', portions: 0, ingredients: [],
  recipeIngredients: [{ name: 'Reis', qty: 750, unit: 'g' }] };
const stock = { id: 's1', name: 'Reis', closed: 1, opened: 0, min: 0,
  unit: 'Packungen', packSize: 500, packUnit: 'g', location: 'Schrank 1' };

test('shows physical shortages separately without purchase actions or persisted rows', () => {
  renderApp({ freezerMeals: [meal], stock: [stock], cooks: [{ id: 'cook:1', slot: 1, mealId: 'm1' }], shopping: [] }, 'Einkaufsliste');
  const section = within(screen.getByRole('region', { name: 'Fehlende Rezeptzutaten' }));
  expect(section.getByText('250 g')).toBeTruthy();
  expect(section.getByText('Reis')).toBeTruthy();
  expect(section.queryAllByRole('button')).toHaveLength(0);
  expect(state().shopping).toEqual([]);
});

test('does not show physical shortages when current stock covers the recipe', () => {
  renderApp({ freezerMeals: [meal], stock: [{ ...stock, packSize: 1000 }], cooks: [{ id: 'cook:1', slot: 1, mealId: 'm1' }], shopping: [] }, 'Einkaufsliste');
  expect(screen.queryByRole('region', { name: 'Fehlende Rezeptzutaten' })).toBeNull();
});
