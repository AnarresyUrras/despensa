import { describe, expect, test, vi } from 'vitest';
import { recommendRecipes, rankRecommendations } from '../../src/features/recipes/recipeRecommendations.js';
import { recommendationShoppingEntries, applyRecommendationShopping, prepareRecommendationShopping } from '../../src/features/shopping/recommendationShopping.js';

import { createShoppingActions } from '../../src/features/shopping/shoppingActions.js';
import { today } from '../../src/utils/dates.js';

const day = '2026-12-23';
const stock = (id, name = 'Rice', fields = {}) => ({ id, name, closed: 1, opened: 0, packSize: 500, packUnit: 'g', ...fields });
const meal = (id, recipeIngredients, fields = {}) => ({ id, name: id, recipeServings: 2, recipeIngredients, ...fields });
const ing = (name = 'Rice', qty = 500, unit = 'g', fields = {}) => ({ name, qty, unit, ...fields });
const evaluate = (recipes, stock, other = {}) => recommendRecipes({ recipes, stock, day, ...other });

describe('recipe recommendation engine', () => {
  test('scales and normalizes compatible units, allocating repeated rows exactly once', () => {
    const recipe = meal('Rice dish', [ing('Rice', '1/4', 'kg'), ing('Rice', 250)]);
    const [ready] = evaluate([recipe], [stock('rice')]);
    expect(ready.status).toBe('ready');
    const [partial] = evaluate([recipe], [stock('rice')], { targetServings: 4 });
    expect(partial.status).toBe('partial');
    expect(partial.rows.map(row => row.required)).toEqual([500, 500]);
    expect(partial.rows.reduce((sum, row) => sum + row.missing, 0)).toEqual(500);
  });

  test('uses residual reassignment when a broad name and normalized reference compete', () => {
    const recipe = meal('Rice dish', [ing(), ing('Other label', 500, 'g', { productId: 'p1' })]);
    const [result] = evaluate([recipe], [stock('a', 'Rice', { productId: 'p1' }), stock('b', 'Rice', { productId: 'p2' })]);
    expect(result.status).toBe('ready');
    expect(result.rows.map(row => row.available)).toEqual([500, 500]);
  });

  test('does not replace explicit normalized identity merely because another product has the same name', () => {
    const recipe = meal('Rice dish', [ing('Rice', 500, 'g', { productId: 'p1' })]);
    const [result] = evaluate([recipe], [stock('a', 'Rice', { productId: 'p2' })]);
    expect(result.rows[0]).toMatchObject({ status: 'short', missing: 500, available: 0 });
  });

  test('known closed stock covers confirmed quantities but estimated opened and incompatible units require review', () => {
    const recipe = meal('Rice dish', [ing('Rice', 600)]);
    const [review] = evaluate([recipe], [stock('rice', 'Rice', { opened: 1, openedRemaining: 150, remainingEstimated: true })]);
    expect(review.rows[0]).toMatchObject({ status: 'review', available: 500, missing: null });
    const [known] = evaluate([recipe], [stock('rice', 'Rice', { opened: 1, openedRemaining: 150 })]);
    expect(known.status).toBe('ready');
    const [incompatible] = evaluate([recipe], [stock('rice', 'Rice', { packUnit: 'ml' })]);
    expect(incompatible.rows[0]).toMatchObject({ status: 'review', missing: null });
  });

  test('honest incomplete and empty data, unspecified yield, unknown units and non-integer pieces', () => {
    const inputs = [
      meal('unknown', [ing('Rice', 'to taste')]),
      meal('unknown unit', [ing('Rice', 2, 'cups')]),
      meal('pieces', [ing('Rice', 0.5, 'Stk')]),
      meal('unknown servings', [ing()], { recipeServings: null }),
      meal('empty', [])
    ];
    expect(evaluate(inputs, [], { targetServings: 2 }).map(row => row.status)).toEqual(Array(5).fill('review'));
    expect(evaluate([inputs[3]], [stock('r')])[0]).toMatchObject({ status: 'ready', target: null });
    expect(evaluate([inputs[3]], [stock('r')], { targetServings: 4 })[0]).toMatchObject({ status: 'review', target: 4 });
    expect(evaluate([meal('known', [ing()])], [])[0].rows[0]).toMatchObject({ status: 'short', missing: 500 });
    expect(evaluate([], [])).toEqual([]);
  });

  test('uses eligible dated and opened stock first, excludes expired and non-ingredients', () => {
    const recipes = [meal('Normal', [ing('Rice')]), meal('Urgent', [ing('Beans')]),
      meal('Expired', [ing('Expired')]), meal('Not an ingredient', [ing('Soap')])];
    const available = [stock('rice'), stock('beans', 'Beans', { expiry: day, closed: 0, opened: 1, openedRemaining: 500 }),
      stock('expired', 'Expired', { expiry: '2026-12-22' }), stock('soap', 'Soap', { usage: 'other' })];
    const ranked = rankRecommendations(evaluate(recipes, available));
    expect(ranked.map(entry => entry.meal.id)).toEqual(['Urgent', 'Normal', 'Expired', 'Not an ingredient']);
    expect(ranked[0].reasonCounts).toEqual({ urgent: 1, soon: 0, opened: 1 });
    expect(ranked.slice(2).map(entry => entry.rows[0])).toEqual([expect.objectContaining({ status: 'short', missing: 500, hasExcluded: true }), expect.objectContaining({ status: 'review', missing: null, hasExcluded: true })]);
    expect(recommendationShoppingEntries({ shopping: [] }, ranked[3])).toEqual([]);
    expect(recommendationShoppingEntries({ shopping: [] }, ranked[2])).toEqual([
      expect.objectContaining({ name: 'Expired', qty: 500 })
    ]);
  });

  test('reserves separate cooking slots but never mutates stock, and excludes freezer ingredients', () => {
    const data = [stock('r')];
    const original = structuredClone(data);
    const recipes = [meal('Planned', [ing()]), meal('New', [ing()]), meal('Raw', [], { freezerItemType: 'ingredient' })];
    const results = evaluate(recipes, data, { cooks: [{ id: 'cook:1', slot: 1, mealId: 'Planned' }] });
    expect(results.map(entry => [entry.meal.id, entry.status])).toEqual([['Planned', 'partial'], ['New', 'partial']]);
    expect(data).toEqual(original);
    const legacy = meal('Old recipe', [], { ingredients: [{ name: 'Rice', qty: 1, stockId: 'r' }] });
    expect(evaluate([legacy, recipes[1]], data, { cooks: [{ id: 'cook:1', slot: 1, mealId: legacy.id }] })[1].status).toBe('partial');
  });

  test('uses only explicit saved time and compatible unique usual-price metadata; ties stable by id', () => {
    const recipes = [meal('z', [ing()], { name: 'Same' }), meal('a', [ing()], { name: 'Same', recipeText: 'Prep time: 15 min\nIngredients:\n500 g Rice\nInstructions:\nCook.' })];
    const entries = evaluate(recipes, [stock('r')], { offers: [{ id: 'c', name: 'Rice', usualPrice: 3, packSize: 1, unit: 'kg' }] });
    expect(entries.map(entry => entry.cost)).toEqual([1.5, 1.5]);
    expect(entries[1].prepMinutes).toBe(15);
    expect(rankRecommendations(entries).map(entry => entry.meal.id)).toEqual(['a', 'z']);
    expect(rankRecommendations(entries, { maxMinutes: '20' }).map(entry => entry.meal.id)).toEqual(['a']);
    expect(rankRecommendations(entries, { sort: 'time' }).map(entry => entry.meal.id)).toEqual(['a', 'z']);
    expect(evaluate(recipes, [], { offers: [] })[0].cost).toBeNull();
  });

  test('only adds confirmed physical shortages, accounting for planned and existing compatible manual rows without duplicates', () => {
    const recipe = meal('Recipe', [ing('Rice', 800), ing('Milk', 300, 'ml'), ing('Spices', 'some')]);
    const planned = meal('Planned', [ing('Rice', 600)]);
    const data = { stock: [stock('r')], freezerMeals: [recipe, planned],
      cooks: [{ id: 'cook:1', slot: 1, mealId: planned.id }], shopping: [{ id: 'manual', name: 'Rice', qty: 0.2, unit: 'kg', done: false }] };
    const recommended = evaluate(data.freezerMeals, data.stock, { cooks: data.cooks })[0];
    const entries = recommendationShoppingEntries(data, recommended);
    expect(entries).toEqual([
      { id: 'physical-manual:["rice","g"]', name: 'Rice', unit: 'g', qty: 700, expected: null },
      { id: 'physical-manual:["milk","ml"]', name: 'Milk', unit: 'ml', qty: 300, expected: null }
    ]);
    const before = structuredClone(data.stock);
    applyRecommendationShopping(data, entries);
    expect(recommendationShoppingEntries(data, recommended)).toEqual([]);
    expect(data.stock).toEqual(before);
  });
});

test('a stale recommendation confirmation is rejected before any shopping mutation', () => {
  const recipe = meal('Recipe', [ing('Rice', 1000)]);
  const data = { stock: [stock('r')], freezerMeals: [recipe], cooks: [], shopping: [] };
  const reviewed = prepareRecommendationShopping(data, { mealId: recipe.id, servings: 2, day: today() });
  expect(reviewed).toHaveLength(1);
  data.stock[0].closed = 2;
  const update = vi.fn(), runInventoryWorkflow = vi.fn(), setMessage = vi.fn();
  const actions = createShoppingActions({ dataRef: { current: data }, update, runInventoryWorkflow, setMessage });
  expect(actions.addRecommendedShortages({ mealId: recipe.id, servings: 2, entries: reviewed })).toBe(false);
  expect(update).not.toHaveBeenCalled();
  expect(runInventoryWorkflow).not.toHaveBeenCalled();
  expect(setMessage).toHaveBeenCalledOnce();
});

test('decimal summation cannot create a duplicate infinitesimal shopping row', () => {
  const recipe = meal('Recipe', [ing('Rice', 0.1), ing('Rice', 0.2)]);
  const data = { stock: [], freezerMeals: [recipe], cooks: [], shopping: [{ id: 'existing', name: 'Rice', qty: 0.3, unit: 'g', done: false }] };
  expect(recommendationShoppingEntries(data, evaluate([recipe], [])[0])).toEqual([]);
});

test('a real unit of shortage is never absorbed into floating-point tolerance at large quantities', () => {
  const recipe = meal('Large recipe', [ing('Rice', Number.MAX_SAFE_INTEGER)]);
  const [result] = evaluate([recipe], [stock('r', 'Rice', { packSize: Number.MAX_SAFE_INTEGER - 1 })]);
  expect(result.rows[0]).toMatchObject({ status: 'short', missing: 1 });
});

test('a same-name non-ingredient does not suppress confirmed sufficient eligible quantities or authorize purchasing an unresolved identity', () => {
  const recipe = meal('Dish', [ing('Rice', 500)]);
  const excluded = stock('other', 'Rice', { usage: 'readyMeal' });
  expect(evaluate([recipe], [excluded, stock('eligible')])[0].status).toBe('ready');
  const [unresolved] = evaluate([recipe], [excluded, stock('eligible', 'Rice', { closed: 0 })]);
  expect(unresolved.status).toBe('review');
  expect(recommendationShoppingEntries({ shopping: [] }, unresolved)).toEqual([]);
});
