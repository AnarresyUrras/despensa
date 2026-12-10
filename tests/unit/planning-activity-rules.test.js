import { describe, expect, test, vi } from 'vitest';

import {
  groupLog,
  recordMovement
} from '../../src/features/activity/movementRules.js';

import {
  reservedPortions,
  savePlanEntry,
  removePlanEntry,
  fillEmptyPlanDays,
  completeLocalPlan,
  assignCookingSlot,
  removeCookingSlot
} from '../../src/features/meal-planning/planRules.js';

import {
  takeLocalPortion,
  addLocalPortion
} from '../../src/features/freezer/portionRules.js';

const meal = (over = {}) => ({
  id: 'fictional-meal',
  name: 'Fictional recipe',
  date: '2026-01-01',
  location: 'Freezer A',
  portions: 5,
  small: 2,
  ...over
});

describe('ARCH-07: Movement recording', () => {
  test('combines local movements without modifying atomic operation entries', () => {
    const item = meal();

    const atomic = {
      id: 'op:fictional-operation',
      name: item.name,
      scope: 'freezer',
      type: 'out',
      qty: 1,
      ts: new Date().toISOString()
    };

    const d = {
      freezerLog: [structuredClone(atomic)]
    };

    recordMovement(
      true, 'user-a', d, item, 'out', 2, 'First'
    );

    recordMovement(
      true, 'user-b', d, item, 'out', 1, 'Second'
    );

    expect(d.freezerLog).toHaveLength(2);

    const local = d.freezerLog.find(
      x => !x.id.startsWith('op:')
    );

    expect(local).toMatchObject({
      qty: 3,
      count: 2,
      note: 'First · Second',
      by: 'user-a, user-b',
      unit: 'Portionen'
    });

    expect(d.freezerLog.find(
      x => x.id === atomic.id
    )).toEqual(atomic);

    expect(groupLog(d.freezerLog)[0].qty).toBe(4);
  });

  test('retains at most 500 local records per scope and preserves cloud append-only behavior', () => {
    const item = meal();

    const entries = Array.from(
      { length: 500 },
      (_, i) => ({
        id: 'old-' + i,
        scope: 'freezer',
        type: 'out',
        name: 'Old meal ' + i,
        qty: 1,
        ts: '2020-01-01T10:00:00Z'
      })
    );

    const stockEntry = {
      id: 'stock-entry',
      scope: 'stock',
      name: 'Rice'
    };

    const local = {
      freezerLog: [...structuredClone(entries), stockEntry]
    };

    recordMovement(true, 'user-a', local, item, 'out', 1);

    expect(local.freezerLog.filter(
      x => x.scope === 'freezer'
    )).toHaveLength(500);

    expect(local.freezerLog).toContain(stockEntry);

    const cloud = { freezerLog: structuredClone(entries) };

    recordMovement(false, 'user-a', cloud, item, 'out', 1);
    recordMovement(false, 'user-a', cloud, item, 'out', 1);
    recordMovement(false, 'user-a', cloud, item, 'out', 0);

    expect(cloud.freezerLog).toHaveLength(502);
    expect(cloud.freezerLog[0].id).not.toBe(cloud.freezerLog[1].id);
  });
});

describe('ARCH-07: Meal planning rules', () => {
  test('counts only unfinished reservations outside the edited date', () => {
    const plan = [
      { mealId: 'm1', date: '2026-01-01', portions: 2 },
      { mealId: 'm1', date: '2026-01-02', portions: 3 },
      { mealId: 'm1', date: '2026-01-03', portions: 4, done: true },
      { mealId: 'm2', date: '2026-01-04', portions: 5 }
    ];

    expect(reservedPortions(plan, 'm1')).toBe(5);

    expect(reservedPortions(
      plan, 'm1', '2026-01-02'
    )).toBe(2);

    expect(reservedPortions(plan, 'unknown')).toBe(0);
  });

  test('replaces an existing daily plan instead of duplicating its ID', () => {
    const d = {
      freezerMeals: [meal()],
      plan: []
    };

    savePlanEntry(d, '2026-01-10', 'fictional-meal', 2);
    savePlanEntry(d, '2026-01-10', 'fictional-meal', 3);
    savePlanEntry(d, '2026-01-11', 'unknown', 2);

    expect(d.plan).toEqual([{
      id: 'plan:2026-01-10',
      date: '2026-01-10',
      mealId: 'fictional-meal',
      mealName: 'Fictional recipe',
      portions: 3,
      done: false
    }]);

    removePlanEntry(d, '2026-01-10');

    expect(d.plan).toEqual([]);
  });

  test('fills dates using the oldest available meals without overbooking portions', () => {
    const d = {
      freezerMeals: [
        meal({
          id: 'newer',
          date: '2026-01-02',
          portions: 3,
          small: 0
        }),
        meal({
          id: 'older',
          date: '2026-01-01',
          portions: 3,
          small: 0
        })
      ],
      plan: [{
        id: 'plan:2026-01-10',
        date: '2026-01-10',
        mealId: 'older',
        portions: 2,
        done: false
      }]
    };

    const before = structuredClone(d.freezerMeals);

    const filled = fillEmptyPlanDays(d, [
      '2026-01-11',
      '2026-01-12',
      '2026-01-13',
      '2026-01-14'
    ]);

    expect(filled).toBe(3);

    expect(d.plan.slice(1).map(
      p => [p.mealId, p.portions]
    )).toEqual([
      ['older', 1],
      ['newer', 2],
      ['newer', 1]
    ]);

    expect(d.freezerMeals).toEqual(before);
  });

  test('completes a local plan only once and consumes medium portions first', () => {
    const item = meal();

    const d = {
      freezerMeals: [item],
      plan: [{
        id: 'plan:2026-01-10',
        date: '2026-01-10',
        mealId: item.id,
        portions: 4,
        done: false
      }]
    };

    const logMove = vi.fn();

    completeLocalPlan(d, d.plan[0].id, logMove);

    expect(d.plan[0].done).toBe(true);
    expect(item.portions).toBe(1);
    expect(item.small).toBe(1);

    completeLocalPlan(d, d.plan[0].id, logMove);

    expect(item.portions).toBe(1);
    expect(item.small).toBe(1);
    expect(logMove).toHaveBeenCalledTimes(1);

    expect(logMove.mock.calls[0][3]).toBe(4);
  });

  test('handles insufficient portions and missing meals without repeated deductions', () => {
    const item = meal({ portions: 2, small: 2 });

    const d = {
      freezerMeals: [item],
      plan: [
        {
          id: 'p1',
          date: '2026-01-10',
          mealId: item.id,
          portions: 8
        },
        {
          id: 'p2',
          date: '2026-01-11',
          mealId: 'missing',
          portions: 3
        }
      ]
    };

    const logMove = vi.fn();

    completeLocalPlan(d, 'p1', logMove);
    completeLocalPlan(d, 'p2', logMove);

    expect(item.portions).toBe(0);
    expect(item.small).toBe(0);
    expect(d.plan.every(p => p.done)).toBe(true);

    expect(logMove).toHaveBeenCalledTimes(1);
    expect(logMove.mock.calls[0][3]).toBe(2);
  });

  test('reuses the cooking slot ID but creates a fresh cooking instance', () => {
    const d = {
      freezerMeals: [meal()],
      cooks: []
    };

    assignCookingSlot(d, 1, 'fictional-meal');

    const first = d.cooks[0].instanceId;

    assignCookingSlot(d, 1, 'fictional-meal');

    expect(d.cooks).toHaveLength(1);
    expect(d.cooks[0].id).toBe('cook:1');
    expect(d.cooks[0].instanceId).not.toBe(first);

    assignCookingSlot(d, 2, 'missing');

    expect(d.cooks).toHaveLength(1);

    removeCookingSlot(d, 1);

    expect(d.cooks).toEqual([]);
  });
});

describe('ARCH-07: Portion rules', () => {
  test('uses medium portions by default and falls back to small portions', () => {
    const item = meal({ portions: 3, small: 2 });
    const d = { freezerMeals: [item] };
    const logMove = vi.fn();

    takeLocalPortion(d, item.id, undefined, logMove);

    expect(item.portions).toBe(2);
    expect(item.small).toBe(2);

    takeLocalPortion(d, item.id, undefined, logMove);

    expect(item.portions).toBe(1);
    expect(item.small).toBe(1);

    expect(logMove).toHaveBeenCalledTimes(2);
  });

  test('does not consume unavailable sizes and increments the selected portion size', () => {
    const item = meal({ portions: 1, small: 1 });
    const d = { freezerMeals: [item] };
    const logMove = vi.fn();

    takeLocalPortion(d, item.id, 'M', logMove);

    expect(item.portions).toBe(1);
    expect(logMove).not.toHaveBeenCalled();

    takeLocalPortion(d, item.id, 'S', logMove);

    expect(item.portions).toBe(0);
    expect(item.small).toBe(0);

    takeLocalPortion(d, item.id, 'S', logMove);

    expect(logMove).toHaveBeenCalledTimes(1);

    addLocalPortion(d, item.id, 'M', logMove);
    addLocalPortion(d, item.id, 'S', logMove);

    expect(item.portions).toBe(2);
    expect(item.small).toBe(1);
    expect(logMove).toHaveBeenCalledTimes(3);
  });
});
