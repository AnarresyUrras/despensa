import { describe, expect, test } from 'vitest';
import { today, addDays } from '../../src/utils/dates.js';

import {
  selectByName,
  selectMeals,
  selectCatalog,
  selectExpiring,
  selectHouseholdTotals,
  selectPlanDays,
  selectPlanByDate,
  selectPlannedByMeal,
  selectCookBySlot,
  selectCategoryNames,
  selectEffectiveCategory,
  selectStockGroups
} from '../../src/domain/householdSelectors.js';

describe('ARCH-07: Household selectors', () => {
  test('filters names and sorts catalog records without modifying source order', () => {
    const input = [
      { id: 'b', name: 'Rice B' },
      { id: 'a', name: 'Rice A' },
      { id: 'c', name: 'Pasta' }
    ];

    const before = structuredClone(input);

    expect(selectByName(input, 'rice').map(x => x.id))
      .toEqual(['b', 'a']);

    expect(selectCatalog(input, 'rice').map(x => x.id))
      .toEqual(['a', 'b']);

    expect(selectByName(input, 'unknown')).toEqual([]);
    expect(input).toEqual(before);
  });

  test('filters meal status and category while keeping empty meals last', () => {
    const meals = [
      { id: 'empty', name: 'Soup A', date: '2026-01-01', portions: 0, category: 'Soup' },
      { id: 'new', name: 'Soup C', date: '2026-01-03', portions: 2, category: 'Soup' },
      { id: 'old', name: 'Soup B', date: '2026-01-02', portions: 1, category: 'Soup' },
      { id: 'other', name: 'Rice', date: '2026-01-01', portions: 2, category: 'Other' }
    ];

    const before = structuredClone(meals);

    expect(selectMeals(meals, 'soup', 'age', '', 'all').map(x => x.id))
      .toEqual(['old', 'new', 'empty']);

    expect(selectMeals(meals, '', 'name', 'Soup', 'in').map(x => x.id))
      .toEqual(['old', 'new']);

    expect(selectMeals(meals, '', 'cat', '', 'empty').map(x => x.id))
      .toEqual(['empty']);

    expect(meals).toEqual(before);
  });

  test('groups unknown locations separately and hides empty groups only during search', () => {
    const categories = [
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B' }
    ];

    const stock = [
      { id: 'rice', name: 'Rice', location: 'A' },
      { id: 'pasta', name: 'Pasta', location: 'Unknown' }
    ];

    const names = selectCategoryNames(categories);

    const groups = selectStockGroups(
      categories, stock, names, ''
    );

    expect(groups.map(g => g.cat.id)).toEqual([
      'a', 'b', '_other'
    ]);

    expect(groups[2].virtual).toBe(true);
    expect(groups[2].items).toEqual([stock[1]]);

    expect(selectStockGroups(
      categories, stock, names, 'a'
    ).map(g => g.cat.id)).toEqual(['a', '_other']);

    expect(selectEffectiveCategory('', names)).toBe('A');
    expect(selectEffectiveCategory('B', names)).toBe('B');
    expect(selectEffectiveCategory('', [])).toBe('Schrank 1');
  });

  test('calculates totals directly from confirmed records', () => {
    const data = {
      stock: [
        { closed: 1, opened: 1, min: 3 },
        { closed: 2, opened: 0, min: 2 },
        { closed: 0, opened: 0, min: 0 }
      ],
      freezerMeals: [
        { portions: 3 },
        { portions: 0 },
        { portions: '2' }
      ],
      shopping: [
        { done: true },
        { done: false }
      ]
    };

    const before = structuredClone(data);

    expect(selectHouseholdTotals(data)).toEqual({
      lowCount: 1,
      totalPortions: 5,
      totalStockUnits: 4,
      doneCount: 1
    });

    expect(data).toEqual(before);
  });

  test('preserves the expiry window and excludes empty stock', () => {
    const now = today();

    const stock = [
      { id: 'limit', expiry: addDays(now, 14), closed: 1, opened: 0 },
      { id: 'expired', expiry: addDays(now, -1), closed: 0, opened: 1 },
      { id: 'outside', expiry: addDays(now, 15), closed: 1, opened: 0 },
      { id: 'empty', expiry: now, closed: 0, opened: 0 },
      { id: 'no-date', expiry: '', closed: 1, opened: 0 }
    ];

    expect(selectExpiring(stock).map(x => x.id))
      .toEqual(['expired', 'limit']);
  });

  test('derives plan dates, unfinished reservations and cooking slots', () => {
    const plan = [
      { date: '2026-12-31', mealId: 'm1', portions: 2, done: false },
      { date: '2027-01-01', mealId: 'm1', portions: 3, done: false },
      { date: '2027-01-02', mealId: 'm1', portions: 7, done: true },
      { date: '2027-01-03', mealId: 'm2', portions: 1, done: false }
    ];

    const days = selectPlanDays('2026-12-31', selectPlanByDate(plan));

    expect(days).toEqual(['2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04']);
    expect(selectPlanDays('2026-12-31')).toEqual(['2026-12-31']);

    expect(selectPlanByDate(plan)['2027-01-01']).toBe(plan[1]);

    expect(selectPlannedByMeal(plan)).toEqual({
      m1: 5,
      m2: 1
    });

    const cooks = [
      { slot: 1, mealId: 'm1' },
      { slot: 2, mealId: 'm2' }
    ];

    expect(selectCookBySlot(cooks)[2]).toBe(cooks[1]);
  });
});
