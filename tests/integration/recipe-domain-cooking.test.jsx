import { expect, test, vi } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import { CookingView } from '../../src/features/meal-planning/CookingView.jsx';

const meal = { id: 'm1', name: 'Reisgericht', recipeIngredients: [{ name: 'Reis', qty: 750, unit: 'g' }] };
const stock = (closed, packSize) => [{ id: 's1', name: 'Reis', closed, opened: 0, packSize, packUnit: 'g' }];
const props = { cookBySlot: { 1: { mealId: 'm1' } }, meals: [meal], fileUrls: {}, needs: { byStock: new Map() }, resolveIngredientStock: vi.fn() };

test('shows physical requirements independently of the current package size', () => {
  const { rerender } = render(<CookingView {...props} stock={stock(2, 500)}/>);
  expect(screen.getByText('Alle Zutaten vorhanden')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Zutaten und Vorrat' }));
  expect(screen.getByText('Reis: 750 g')).toBeTruthy();
  expect(screen.getByText('Vorrat: 1000 g')).toBeTruthy();
  expect(screen.getByText('Ausreichend')).toBeTruthy();
  rerender(<CookingView {...props} stock={stock(1, 1000)}/>);
  expect(screen.getByText('Vorrat: 1000 g')).toBeTruthy();
  rerender(<CookingView {...props} stock={stock(1, 500)}/>);
  expect(screen.getByText('Es fehlen 250 g')).toBeTruthy();
});

test('does not count the same physical stock twice across cooking slots', () => {
  render(<CookingView {...props} cookBySlot={{ 1: { mealId: 'm1' }, 2: { mealId: 'm1' } }} stock={stock(2, 500)}/>);
  for (const summary of screen.getAllByRole('button', { name: 'Zutaten und Vorrat' })) fireEvent.click(summary);
  expect(within(screen.getByRole('article', { name: 'Kochen 1' })).getByText('Ausreichend')).toBeTruthy();
  expect(within(screen.getByRole('article', { name: 'Kochen 2' })).getByText('Es fehlen 500 g')).toBeTruthy();
});

test('offers a single explicit action for the planned physical shortages', () => {
  const addMissingRecipeIngredients = vi.fn();
  const { rerender } = render(<CookingView {...props} stock={stock(1, 500)} addMissingRecipeIngredients={addMissingRecipeIngredients}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Fehlende Zutaten (1)' }));
  fireEvent.click(screen.getByRole('button', { name: 'Zur Einkaufsliste (1)' }));
  expect(addMissingRecipeIngredients).toHaveBeenCalledTimes(1);
  rerender(<CookingView {...props} stock={stock(2, 500)} addMissingRecipeIngredients={addMissingRecipeIngredients}/>);
  expect(screen.queryByRole('button', { name: /Zur Einkaufsliste/ })).toBeNull();
});

test('selects all shortages by default and submits only the checked ingredients', () => {
  const onAdd = vi.fn();
  const meals = [{ ...meal, recipeIngredients: [...meal.recipeIngredients, { name: 'Tomaten', qty: 400, unit: 'g' }] }];
  render(<CookingView {...props} meals={meals} stock={stock(1, 500)} addMissingRecipeIngredients={onAdd}/>);
  const toggle = screen.getByRole('button', { name: 'Fehlende Zutaten (2)' });
  const panel = document.getElementById(toggle.getAttribute('aria-controls'));
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(panel.hidden).toBe(true);
  expect(screen.queryByRole('checkbox', { name: /Reis/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /Zur Einkaufsliste/ })).toBeNull();
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(panel.hidden).toBe(false);
  const rice = screen.getByRole('checkbox', { name: /Reis/ });
  const tomatoes = screen.getByRole('checkbox', { name: /Tomaten/ });
  expect(rice.checked).toBe(true);
  expect(tomatoes.checked).toBe(true);
  fireEvent.click(rice);
  fireEvent.click(toggle);
  expect(panel.hidden).toBe(true);
  fireEvent.click(toggle);
  expect(screen.getByRole('checkbox', { name: /Reis/ }).checked).toBe(false);
  expect(screen.getByRole('checkbox', { name: /Tomaten/ }).checked).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Zur Einkaufsliste (1)' }));
  expect(onAdd).toHaveBeenCalledWith([JSON.stringify(['tomaten', 'g'])]);
  fireEvent.click(tomatoes);
  expect(screen.getByRole('button', { name: 'Zur Einkaufsliste (0)' }).disabled).toBe(true);
});
