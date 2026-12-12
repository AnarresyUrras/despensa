import { expect, test } from 'vitest';
import { screen } from '@testing-library/react';
import { answerPrompts, click, renderApp, state } from '../helpers.jsx';
import { toRows } from '../../src/domain/householdData.js';
import { today } from '../../src/utils/dates.js';

// Read both legacy and new representations so the same test measures the
// physical batch invariant before and after the domain migration.
function physicalBatches(data, recipeId) {
  return toRows(data, 'fictional-household', 'fictional-client')
    .flatMap(({ kind, data: item }) => {
      if (kind === 'meal' && item.id === recipeId && item.portions > 0) {
        return [{
          preparedOn: item.date,
          medium: item.portions - (item.small || 0),
          small: item.small || 0
        }];
      }
      if (kind === 'cooked_batch' && item.recipeId === recipeId &&
          item.medium + item.small > 0) {
        return [{
          preparedOn: item.preparedOn,
          medium: item.medium,
          small: item.small
        }];
      }
      return [];
    });
}

test('DOMAIN-01: cooking an existing recipe preserves the earlier batch', () => {
  const recipeId = 'fictional-soup';
  const oldDate = '2020-01-01';
  renderApp({
    freezerMeals: [{
      id: recipeId, name: 'Fictional soup', date: oldDate,
      portions: 3, small: 1, location: 'Großer Gefrierschrank',
      ingredients: []
    }],
    cooks: [],
    stock: []
  });

  click(screen.getAllByText('Rezept wählen')[0]);
  click(screen.getByText('Fictional soup', { selector: 'b' }).closest('button'));
  answerPrompts('3', '2');
  click(screen.getByText('Gekocht'));

  const batches = physicalBatches(state(), recipeId);
  expect(batches.reduce((sum, batch) => sum + batch.medium, 0)).toBe(5);
  expect(batches.reduce((sum, batch) => sum + batch.small, 0)).toBe(3);
  expect(batches).toHaveLength(2);
  expect(batches).toEqual(expect.arrayContaining([
    { preparedOn: oldDate, medium: 2, small: 1 },
    { preparedOn: today(), medium: 3, small: 2 }
  ]));
});
