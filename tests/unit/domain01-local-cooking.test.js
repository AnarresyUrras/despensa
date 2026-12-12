import { test, expect } from 'vitest';
import { appendLocalCookingBatch, projectLocalCookedMeals, reconcileLocalCookedMeals, localCookedSnapshot } from '../../src/domain/localCookedMeals.js';

const recipeId = 'soup';
const legacy = () => ({
  freezerMeals: [{ id: recipeId, name: 'Soup', portions: 3, small: 1, date: '2020-01-01', location: 'Freezer A', box: '1', ingredients: [], photoPath: 'photo.png', pdfPath: 'recipe.pdf' }],
  recipes: [], cookedBatches: [], plan: [], cooks: []
});
const cook = (source, medium = 3, small = 2, date = '2026-12-11') => {
  const draft = structuredClone(source);
  appendLocalCookingBatch(draft, draft.freezerMeals[0], medium, small, date);
  return reconcileLocalCookedMeals(source, draft);
};

test('cooking with existing portions persists separate real batches and one recipe', () => {
  const source = legacy();
  const result = cook(source);
  const snapshot = localCookedSnapshot(result);
  expect(snapshot.freezerMeals).toEqual([]);
  expect(snapshot.recipes).toEqual([{ id: recipeId, name: 'Soup', ingredients: [], photoPath: 'photo.png', pdfPath: 'recipe.pdf' }]);
  expect(snapshot.cookedBatches.map(({ preparedOn, medium, small }) => ({ preparedOn, medium, small }))).toEqual([
    { preparedOn: '2020-01-01', medium: 2, small: 1 },
    { preparedOn: '2026-12-11', medium: 3, small: 2 }
  ]);
  expect(result.freezerMeals[0]).toMatchObject({ portions: 8, small: 3, date: '2020-01-01' });
  expect(source).toEqual(legacy());
});

test('reload reconstructs the view without counting portions twice; another cook appends a third batch', () => {
  const first = localCookedSnapshot(cook(legacy()));
  const restored = projectLocalCookedMeals(JSON.parse(JSON.stringify(first)));
  expect(restored.freezerMeals[0]).toMatchObject({ portions: 8, small: 3 });
  const next = localCookedSnapshot(cook(restored, 1, 0, '2026-12-12'));
  expect(next.cookedBatches).toHaveLength(3);
  expect(next.cookedBatches.slice(0, 2)).toEqual(first.cookedBatches);
  expect(next.freezerMeals).toEqual([]);
});

test('consumption of a medium portion updates the oldest batch only', () => {
  const source = cook(legacy());
  const next = structuredClone(source);
  next.freezerMeals[0].portions -= 1;
  const result = reconcileLocalCookedMeals(source, next);
  expect(result.cookedBatches[0]).toMatchObject({ medium: 1, small: 1, preparedOn: '2020-01-01' });
  expect(result.cookedBatches[1]).toEqual(source.cookedBatches[1]);
  expect(result.freezerMeals[0].portions).toBe(7);
});

test('recipe metadata editing leaves physical batch dates and quantities untouched', () => {
  const source = cook(legacy());
  const next = structuredClone(source);
  next.freezerMeals[0].name = 'New name';
  const result = reconcileLocalCookedMeals(source, next);
  expect(result.recipes[0].name).toBe('New name');
  expect(result.cookedBatches).toEqual(source.cookedBatches);
});

test('ambiguous legacy edits cannot overwrite the dates or increase the counts of multiple batches', () => {
  const source = cook(legacy());
  const next = structuredClone(source);
  next.freezerMeals[0].date = '2026-12-09';
  expect(() => reconcileLocalCookedMeals(source, next)).toThrow();
  const other = structuredClone(source);
  other.freezerMeals[0].portions++;
  expect(() => reconcileLocalCookedMeals(source, other)).toThrow();
});

test('taking portions cannot consume reserved quantities; completing the plan can', () => {
  const source = cook(legacy());
  source.plan = [{ id: 'plan:2026-12-12', mealId: recipeId, portions: 8, done: false }];
  const next = structuredClone(source);
  next.freezerMeals[0].portions--;
  expect(() => reconcileLocalCookedMeals(source, next)).toThrow();
  next.plan[0].done = true;
  expect(reconcileLocalCookedMeals(source, next).freezerMeals[0].portions).toBe(7);
});
