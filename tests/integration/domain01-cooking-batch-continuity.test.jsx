import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import App from '../../src/App.jsx';
import { answerPrompts, click, goTab, renderApp, state } from '../helpers.jsx';
import { today } from '../../src/utils/dates.js';

test('DOMAIN-01: independent local batches survive reload and oldest-batch consumption', () => {
  const recipeId = 'fictional-soup';
  const ui = renderApp({
    freezerMeals: [{ id: recipeId, name: 'Fictional soup', date: '2020-01-01',
      portions: 3, small: 1, location: 'Großer Gefrierschrank', ingredients: [] }],
    cooks: [], stock: []
  });

  click(screen.getAllByText('Rezept wählen')[0]);
  click(screen.getByText('Fictional soup', { selector: 'b' }).closest('button'));
  answerPrompts('3', '2');
  click(screen.getByText('Gekocht'));

  const first = state();
  expect(first.recipes.filter(recipe => recipe.id === recipeId)).toHaveLength(1);
  expect(first.freezerMeals.some(meal => meal.id === recipeId)).toBe(false);
  expect(first.cookedBatches).toHaveLength(2);

  ui.unmount();
  render(<App />);
  goTab('Gefrierschrank');
  click(screen.getByTitle('1 M-Portion entnehmen'));

  const after = state();
  expect(after.cookedBatches).toHaveLength(2);
  expect(after.cookedBatches.find(batch => batch.preparedOn === '2020-01-01'))
    .toMatchObject({ medium: 1, small: 1 });
  expect(after.cookedBatches.find(batch => batch.preparedOn === today()))
    .toEqual(first.cookedBatches.find(batch => batch.preparedOn === today()));
  expect(after.freezerMeals.some(meal => meal.id === recipeId)).toBe(false);
});
