import { describe, test, expect } from 'vitest';
import { fillCookingCompletion } from '../cookingCompletion.jsx';
import { screen } from '@testing-library/react';
import { renderExpandedInventoryApp as renderApp, click, type, field, goExpandedInventoryTab as goTab, mealCard, buttonIn, state } from '../helpers.jsx';

describe('Freezer and recipe navigation (ARCH-04)', () => {
  test('preserves unsaved preparation and ingredient values across inventory and history views', () => {
    renderApp({}, 'Gefrierschrank');
    click(screen.getByText('Zubereitung erfassen'));
    type(screen.getByPlaceholderText('z. B. Linseneintopf'), 'Test Kartoffelsuppe');
    type(field('Rezepttext / Notizen'), 'Fictional preparation notes');
    click(screen.getByRole('button', { name: 'Zutat' }));
    type(screen.getByPlaceholderText('Name der Zutat'), 'Test Kartoffeln');
    click(screen.getByRole('button', { name: /Bewegungen \(0\)/ }));
    expect(screen.queryByPlaceholderText('z. B. Linseneintopf')).toBeNull();
    expect(screen.getByText(/Noch keine Bewegungen/)).toBeTruthy();
    click(screen.getByRole('button', { name: 'Bestand' }));
    expect(screen.getByPlaceholderText('z. B. Linseneintopf').value).toBe('Test Kartoffelsuppe');
    expect(field('Rezepttext / Notizen').value).toBe('Fictional preparation notes');
    expect(screen.getByPlaceholderText('Name der Zutat').value).toBe('Test Kartoffeln');
    expect(state().freezerMeals).toHaveLength(2);
  });

  test('preserves expanded freezer actions while navigating and does not persist cancelled edits', () => {
    renderApp({ freezerMeals: [{
      id: 'm1', name: 'Test Suppe', date: '2026-01-01', portions: 3,
      location: 'Großer Gefrierschrank', recipeText: 'Fictional recipe details',
      ingredients: [{ stockId: '', name: 'Test Salz', qty: 1 }]
    }] }, 'Gefrierschrank');
    click(buttonIn(mealCard('Test Suppe'), 'Details'));
    expect(screen.queryByText('Fictional recipe details')).toBeNull();
    expect(buttonIn(mealCard('Test Suppe'), 'Rezept öffnen')).toBeTruthy();
    goTab('Vorrat');
    expect(screen.queryByText('Fictional recipe details')).toBeNull();
    goTab('Gefrierschrank');
    expect(screen.queryByText('Fictional recipe details')).toBeNull();
    expect(buttonIn(mealCard('Test Suppe'), 'Rezept öffnen')).toBeTruthy();
    click(buttonIn(mealCard('Test Suppe'), 'Bearbeiten'));
    type(field('Rezepttext / Notizen'), 'Uncommitted recipe edit');
    type(screen.getByPlaceholderText('Name der Zutat'), 'Test Pfeffer');
    click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByText('Fictional recipe details')).toBeNull();
    expect(buttonIn(mealCard('Test Suppe'), 'Rezept öffnen')).toBeTruthy();
    expect(state().freezerMeals[0].recipeText).toBe('Fictional recipe details');
    expect(state().freezerMeals[0].ingredients[0].name).toBe('Test Salz');
  });
});

test('freezing a cooked recipe keeps the original ID, notes and attachments without copying the recipe', () => {
  const recipe = { id: 'soup', name: 'Test Suppe', portions: 0, small: 0, date: '2026-01-01',
    ingredients: [], recipeText: 'Keep these notes', recipeSteps: ['Simmer gently'],
    recipeUrl: 'https://example.invalid/soup', pdfPath: 'fixture/soup.pdf', photoPath: 'fixture/soup.jpg' };
  renderApp({ freezerMeals: [recipe], freezerLayouts: [], cooks: [{ id: 'cook:1', slot: 1, mealId: recipe.id }] });
  click(screen.getByRole('button', { name: 'Gekocht' }));
  fillCookingCompletion(2, 0);
  const saved = state();
  expect(saved.freezerMeals).toHaveLength(1);
  expect(saved.freezerMeals[0]).toMatchObject({ ...recipe, portions: 2, date: expect.any(String) });
  goTab('Gefrierschrank');
  const card = mealCard(recipe.name);
  expect(card.querySelector('time').dateTime).toBe(saved.freezerMeals[0].date);
  click(buttonIn(card, 'Details'));
  expect(card.textContent).not.toContain(recipe.recipeText);
  expect(card.textContent).not.toContain('PDF');
  expect(card.querySelector('a[href="https://example.invalid/soup"]')).toBeNull();
  click(buttonIn(card, 'Rezept öffnen'));
  expect(screen.getByRole('heading', { name: recipe.name })).toBeTruthy();
  expect(screen.getByText('Simmer gently')).toBeTruthy();
  expect(screen.getByText(recipe.recipeText)).toBeTruthy();
  expect(state().freezerMeals).toEqual(saved.freezerMeals);
});

test('raw freezer ingredients have no recipe shortcut', () => {
  renderApp({ freezerMeals: [{ id: 'raw', name: 'Test peas', freezerItemType: 'ingredient',
    portions: 1, small: 0, date: '2026-01-01', ingredients: [] }] }, 'Gefrierschrank');
  const card = mealCard('Test peas');
  click(buttonIn(card, 'Details'));
  expect(buttonIn(card, 'Rezept öffnen')).toBeUndefined();
});
