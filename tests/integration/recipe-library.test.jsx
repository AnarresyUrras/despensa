import { describe, test, expect, vi } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import { renderApp, state, goTab, click, type } from '../helpers.jsx';

const soup = { id: 'm1', name: 'Fictional soup', category: 'Suppe', portions: 0, small: 0, date: '2026-01-01',
  recipeServings: 4, recipeIngredients: [{ name: 'Carrot', qty: 100, unit: 'g' }], recipeSteps: ['Cook carrots'] };
const frozen = { ...soup, id: 'm2', name: 'Fictional frozen recipe', portions: 3, small: 1 };
const ingredient = { ...soup, id: 'm3', name: 'Fictional ingredient', freezerItemType: 'ingredient', portions: 2 };
const button = name => screen.getByRole('button', { name, exact: true });

describe('RECIPE-04 standalone library', () => {
  test('shows zero-portion recipes but never raw freezer ingredients; browsing preserves data', () => {
    renderApp({ freezerMeals: [soup, frozen, ingredient] }, 'Rezepte');
    const before = state();
    expect(screen.getByRole('heading', { name: 'Rezepte' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Fictional soup/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Fictional ingredient/ })).toBeNull();
    click(screen.getByRole('button', { name: /Fictional soup/ }));
    expect(screen.getByText('Cook carrots')).toBeTruthy();
    expect(screen.getByText('100 g')).toBeTruthy();
    type(screen.getByRole('textbox', { name: 'Rezept suchen…' }), 'not found');
    expect(screen.getByText('Keine passenden Rezepte.')).toBeTruthy();
    expect(state()).toEqual(before);
  });

  test('creates a recipe without cooking, edits metadata and retains frozen portions', async () => {
    renderApp({ freezerMeals: [soup, frozen, ingredient] }, 'Rezepte');
    const before = state();
    click(button('Neues Rezept'));
    type(screen.getByLabelText('Name des Rezepts'), 'Fictional pasta');
    click(button('Speichern'));
    await waitFor(() => expect(state().freezerMeals.find(meal => meal.name === 'Fictional pasta')?.portions).toBe(0));
    expect(state().stock).toEqual(before.stock);
    expect(state().freezerLog).toEqual(before.freezerLog);
    click(screen.getByRole('button', { name: /Fictional frozen recipe/ }));
    click(button('Rezept bearbeiten'));
    type(screen.getByLabelText('Name des Rezepts'), 'Renamed frozen recipe');
    click(button('Speichern'));
    await waitFor(() => expect(state().freezerMeals.find(meal => meal.id === frozen.id).name).toBe('Renamed frozen recipe'));
    expect(state().freezerMeals.find(meal => meal.id === frozen.id)).toMatchObject({ portions: 3, small: 1 });
    expect(state().stock).toEqual(before.stock);
    expect(state().freezerLog).toEqual(before.freezerLog);
    goTab('Gefrierschrank');
    goTab('Rezepte');
    expect(screen.getByRole('button', { name: /Renamed frozen recipe/ })).toBeTruthy();
  });

  test('guards deletion with stored portions or plans; deletes an unused recipe without a stock movement', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true));
    renderApp({ freezerMeals: [soup, frozen, ingredient] }, 'Rezepte');
    click(screen.getByRole('button', { name: /Fictional frozen recipe/ }));
    const detail = screen.getByRole('article', { name: 'Rezeptdetails' });
    click(within(detail).getByText('Weitere Aktionen'));
    expect(within(detail).getByRole('button', { name: 'Rezept löschen' }).disabled).toBe(true);
    click(screen.getByRole('button', { name: /Fictional soup/ }));
    const before = state();
    const remove = screen.getByRole('button', { name: 'Rezept löschen' });
    click(remove);
    await waitFor(() => expect(state().freezerMeals.some(meal => meal.id === soup.id)).toBe(false));
    expect(state().freezerLog).toEqual(before.freezerLog);
    expect(state().stock).toEqual(before.stock);
  });

  test('plans an existing zero-portion recipe and enters the same cooking mode', async () => {
    renderApp({ freezerMeals: [soup] }, 'Rezepte');
    const before = state();
    click(button('Einplanen'));
    click(button('Kochsitzung 1 – frei'));
    await waitFor(() => expect(state().cooks[0]?.mealId).toBe(soup.id));
    expect(state().stock).toEqual(before.stock);
    click(button('Kochen'));
    await waitFor(() => expect(screen.getByText('Cook carrots')).toBeTruthy());
    expect(state().freezerMeals[0].portions).toBe(0);
  });
});
