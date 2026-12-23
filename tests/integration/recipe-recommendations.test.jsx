import { test, expect, vi } from 'vitest';
import { screen, within, waitFor, fireEvent } from '@testing-library/react';
import { renderApp, state, click, type } from '../helpers.jsx';

const stock = [{ id: 's1', name: 'Fictional beans', location: 'Schrank 1', closed: 1, opened: 0, unit: 'Packungen', packSize: 500, packUnit: 'g' }];
const recipe = (id, name, qty) => ({ id, name, date: '2026-01-01', portions: 0, recipeServings: 2, recipeIngredients: [{ name: 'Fictional beans', qty, unit: 'g' }], recipeSteps: ['Cook.'] });
const button = name => screen.getByRole('button', { name, exact: true });

test('recommendation filters, explanation, scaling and explicit shopping confirmation are linked to the recipe library', async () => {
  const confirm = vi.fn(() => false);
  vi.stubGlobal('confirm', confirm);
  renderApp({ stock, freezerMeals: [recipe('a', 'Bean salad', 200), recipe('b', 'Bean stew', 400)], catalog: [], shopping: [] }, 'Rezepte');
  const before = state();
  click(button('Was kann ich kochen?'));
  const detail = screen.getByRole('article', { name: 'Rezeptdetails' });
  type(screen.getByLabelText('Gewünschte Portionen'), '4');
  fireEvent.change(screen.getByLabelText('Verfügbarkeit'), { target: { value: 'ready' } });
  expect(screen.queryByRole('button', { name: /Bean stew/ })).toBeNull();
  expect(screen.getByRole('button', { name: /Bean salad/ })).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Verfügbarkeit'), { target: { value: 'partial' } });
  click(screen.getByRole('button', { name: /Bean stew/ }));
  const recommendation = within(detail).getByRole('region', { name: 'Vorratsempfehlung' });
  expect(within(recommendation).getByText('Benötigt: 800 g')).toBeTruthy();
  expect(within(recommendation).getByText('Fehlt: 300 g')).toBeTruthy();
  click(within(recommendation).getByText('Warum empfohlen?'));
  expect(within(recommendation).getByText(/Bis zu 100 Punkte/)).toBeTruthy();
  click(within(recommendation).getByRole('button', { name: 'Fehlmengen übernehmen' }));
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('300 g'));
  expect(state()).toEqual(before);
  confirm.mockReturnValue(true);
  click(within(recommendation).getByRole('button', { name: 'Fehlmengen übernehmen' }));
  await waitFor(() => expect(state().shopping).toEqual([
    expect.objectContaining({ name: 'Fictional beans', qty: 300, unit: 'g', done: false })
  ]));
  expect(within(recommendation).queryByRole('button', { name: 'Fehlmengen übernehmen' })).toBeNull();
  expect(state().stock).toEqual(before.stock);
  expect(state().freezerMeals).toEqual(before.freezerMeals);
  expect(state().cooks).toEqual(before.cooks);
});
