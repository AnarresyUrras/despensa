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
  expect(screen.getByText('Rezept: 750 g')).toBeTruthy();
  expect(screen.getByText('Vorrat: 1000 g')).toBeTruthy();
  expect(screen.getByText('Ausreichend')).toBeTruthy();
  rerender(<CookingView {...props} stock={stock(1, 1000)}/>);
  expect(screen.getByText('Vorrat: 1000 g')).toBeTruthy();
  rerender(<CookingView {...props} stock={stock(1, 500)}/>);
  expect(screen.getByText('250 g fehlen')).toBeTruthy();
});

test('does not count the same physical stock twice across cooking slots', () => {
  render(<CookingView {...props} cookBySlot={{ 1: { mealId: 'm1' }, 2: { mealId: 'm1' } }} stock={stock(2, 500)}/>);
  for (const summary of screen.getAllByRole('button', { name: 'Zutaten und Vorrat' })) fireEvent.click(summary);
  expect(within(screen.getByRole('article', { name: 'Kochen 1' })).getByText('Ausreichend')).toBeTruthy();
  expect(within(screen.getByRole('article', { name: 'Kochen 2' })).getByText('500 g fehlen')).toBeTruthy();
});

test('offers a single explicit action for the planned physical shortages', () => {
  const addMissingRecipeIngredients = vi.fn();
  const { rerender } = render(<CookingView {...props} stock={stock(1, 500)} addMissingRecipeIngredients={addMissingRecipeIngredients}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Zutaten und Vorrat' }));
  fireEvent.click(screen.getByRole('button', { name: 'Zur Einkaufsliste (1)' }));
  expect(addMissingRecipeIngredients).toHaveBeenCalledTimes(1);
  rerender(<CookingView {...props} stock={stock(2, 500)} addMissingRecipeIngredients={addMissingRecipeIngredients}/>);
  expect(screen.queryByRole('button', { name: /Zur Einkaufsliste/ })).toBeNull();
});

test('selects all shortages by default and submits only the checked ingredients', () => {
  const onAdd = vi.fn();
  const meals = [{ ...meal, recipeIngredients: [...meal.recipeIngredients, { name: 'Tomaten', qty: 400, unit: 'g' }] }];
  render(<CookingView {...props} meals={meals} stock={stock(1, 500)} addMissingRecipeIngredients={onAdd}/>);
  const toggle = screen.getByRole('button', { name: 'Zutaten und Vorrat' });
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

test('shows one filtered review with shopping selections when only one recipe is planned', () => {
  const onAdd = vi.fn();
  const mealWithMixedIngredients = { ...meal, recipeIngredients: [
    { name: 'Reis', qty: 750, unit: 'g' },
    { name: 'Pfeffer', qty: null, unit: '' },
    { name: 'Bohnen', qty: 200, unit: 'g' }
  ] };
  render(<CookingView {...props} meals={[mealWithMixedIngredients]} stock={[
    ...stock(1, 500), { id: 's2', name: 'Bohnen', closed: 1, opened: 0, packSize: 400, packUnit: 'g' }
  ]} addMissingRecipeIngredients={onAdd}/>);
  const toggle = screen.getByRole('button', { name: 'Zutaten und Vorrat' });
  expect(screen.queryByRole('button', { name: 'Fehlende Zutaten (1)' })).toBeNull();
  fireEvent.click(toggle);
  const list = within(screen.getByRole('list', { name: 'Zutaten und Vorrat' }));
  expect(list.getAllByRole('listitem')).toHaveLength(1);
  expect(list.getByText('Reis')).toBeTruthy();
  expect(list.queryByText('Pfeffer')).toBeNull();
  const add = screen.getByRole('button', { name: 'Zur Einkaufsliste (1)' });
  expect(add.compareDocumentPosition(screen.getByRole('list', { name: 'Zutaten und Vorrat' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(list.getByRole('checkbox', { name: /Reis/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Prüfen (1)' }));
  expect(list.getByText('Pfeffer')).toBeTruthy();
  expect(list.queryByRole('checkbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Da (1)' }));
  expect(list.getByText('Bohnen')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Fehlt (1)' }));
  const checkbox = list.getByRole('checkbox', { name: /Reis/ });
  expect(checkbox.checked).toBe(false);
  fireEvent.click(checkbox);
  fireEvent.click(screen.getByRole('button', { name: 'Zur Einkaufsliste (1)' }));
  expect(onAdd).toHaveBeenCalledWith([JSON.stringify(['reis', 'g'])]);
});

test('keeps aggregated physical shopping quantities across two planned recipes', () => {
  const onAdd = vi.fn();
  const second = { id: 'm2', name: 'Zweites Reisgericht', recipeIngredients: [{ name: 'Reis', qty: 450, unit: 'g' }] };
  render(<CookingView {...props} meals={[meal, second]} cookBySlot={{ 1: { mealId: meal.id }, 2: { mealId: second.id } }}
    stock={stock(1, 500)} addMissingRecipeIngredients={onAdd}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Fehlende Zutaten (1)' }));
  const combined = within(screen.getByRole('group', { name: 'Fehlende Zutaten' }));
  expect(combined.getByText('700 g')).toBeTruthy();
  fireEvent.click(combined.getByRole('button', { name: 'Zur Einkaufsliste (1)' }));
  expect(onAdd).toHaveBeenCalledWith([JSON.stringify(['reis', 'g'])]);
});
