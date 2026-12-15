import { describe, test, expect } from 'vitest';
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

  test('preserves expanded recipe details while navigating and does not persist cancelled edits', () => {
    renderApp({ freezerMeals: [{
      id: 'm1', name: 'Test Suppe', date: '2026-01-01', portions: 3,
      location: 'Großer Gefrierschrank', recipeText: 'Fictional recipe details',
      ingredients: [{ stockId: '', name: 'Test Salz', qty: 1 }]
    }] }, 'Gefrierschrank');
    click(buttonIn(mealCard('Test Suppe'), 'Details'));
    expect(screen.getByText('Fictional recipe details')).toBeTruthy();
    goTab('Vorrat');
    expect(screen.queryByText('Fictional recipe details')).toBeNull();
    goTab('Gefrierschrank');
    expect(screen.getByText('Fictional recipe details')).toBeTruthy();
    click(buttonIn(mealCard('Test Suppe'), 'Bearbeiten'));
    type(field('Rezepttext / Notizen'), 'Uncommitted recipe edit');
    type(screen.getByPlaceholderText('Name der Zutat'), 'Test Pfeffer');
    click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(screen.getByText('Fictional recipe details')).toBeTruthy();
    expect(state().freezerMeals[0].recipeText).toBe('Fictional recipe details');
    expect(state().freezerMeals[0].ingredients[0].name).toBe('Test Salz');
  });
});
