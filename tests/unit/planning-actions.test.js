import {
  beforeEach,
  describe,
  expect,
  test,
  vi
} from 'vitest';

import {
  createPlanActions
} from '../../src/features/meal-planning/planActions.js';

import {
  createPlanProcessor
} from '../../src/features/meal-planning/planProcessor.js';

import {
  createCookingActions
} from '../../src/features/meal-planning/cookingActions.js';

import {
  completeMealPlan,
  readPlanCompletion
} from '../../src/services/mealPlanOperations.js';

import {
  today,
  addDays
} from '../../src/utils/dates.js';

vi.mock(
  '../../src/services/mealPlanOperations.js',
  async importOriginal => {
    const original = await importOriginal();

    return {
      ...original,
      completeMealPlan: vi.fn(),
      readPlanCompletion: vi.fn()
    };
  }
);

beforeEach(() => {
  completeMealPlan.mockReset();
  readPlanCompletion.mockReset();
});

const ref = current => ({ current });

function setup(over = {}) {
  const date = addDays(today(), -1);

  const meal = {
    id: 'meal-1',
    name: 'Fictional meal',
    date: '2026-01-01',
    portions: 5,
    small: 2,
    ingredients: []
  };

  const planEntry = {
    id: 'plan:' + date,
    date,
    mealId: meal.id,
    mealName: meal.name,
    portions: 4,
    done: false
  };

  const data = {
    stock: [],
    freezerMeals: [meal],
    freezerLog: [],
    shopping: [],
    plan: [planEntry],
    cooks: []
  };

  const scope = {
    hid: 'fictional-household',
    userId: 'fictional-user'
  };

  const dependencies = {
    supabase: null,
    readyRef: ref(true),
    processingRef: ref(false),
    mutationRef: ref(null),
    pendingAdjustmentRef: ref(null),
    fileActionRef: ref(null),
    logoutPendingRef: ref(false),
    adjustmentReadRef: ref(null),
    pendingPlansRef: ref(new Set()),

    captureScope: vi.fn(() => scope),
    isCurrentScope: vi.fn(() => true),

    dataRef: ref(data),
    days: [date, today()],
    planByDate: {
      [date]: planEntry
    },

    setMessage: vi.fn(),
    setPlanBusy: vi.fn(),
    applyConfirmed: vi.fn(),
    logMove: vi.fn(),
    offerMissing: vi.fn(),
    runInventoryWorkflow: vi.fn(),

    KEY_BY_KIND: {
      plan: 'plan',
      meal: 'freezerMeals',
      log: 'freezerLog'
    },

    update: vi.fn((mutator, onSuccess) => {
      mutator(data);
      onSuccess?.();
      return true;
    }),

    formRetry: vi.fn((kind, values) => ({
      kind,
      signature: JSON.stringify(values)
    })),

    ...over
  };

  return {
    data,
    meal,
    planEntry,
    scope,
    dependencies,
    planning: createPlanActions(dependencies),
    processor: createPlanProcessor(dependencies),
    cooking: createCookingActions(dependencies)
  };
}

describe('ARCH-08: Planning actions', () => {
  test('preserves reserved portions and deterministic daily plan identity', () => {
    const {
      planning,
      data,
      meal,
      planEntry
    } = setup();

    expect(planning.reservedFor(meal.id)).toBe(4);

    expect(
      planning.reservedFor(meal.id, planEntry.date)
    ).toBe(0);

    const onSuccess = vi.fn();

    planning.savePlan(
      planEntry.date,
      meal.id,
      2,
      onSuccess
    );

    expect(data.plan).toHaveLength(1);
    expect(data.plan[0].id).toBe(planEntry.id);
    expect(data.plan[0].portions).toBe(2);

    expect(onSuccess).toHaveBeenCalledTimes(1);

    planning.removePlan(planEntry.date);

    expect(data.plan).toEqual([]);
  });

  test('does not replace an occupied date when creating a new plan', () => {
    const { planning, data, meal, planEntry, dependencies } = setup();
    const before = structuredClone(data.plan);
    const onSuccess = vi.fn();
    expect(planning.savePlan(planEntry.date, meal.id, 1, onSuccess, true)).toBe(false);
    expect(data.plan).toEqual(before);
    expect(dependencies.update).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  test('fills empty dates using only unreserved portions', () => {
    const {
      planning,
      data,
      meal
    } = setup();

    planning.fillPlan();

    expect(data.plan).toHaveLength(2);

    expect(data.plan[1]).toMatchObject({
      date: today(),
      mealId: meal.id,
      portions: 1,
      done: false
    });

    expect(meal.portions).toBe(5);
    expect(meal.small).toBe(2);
  });
});

describe('ARCH-08: Cooking actions', () => {
  test('completes cooking through the existing atomic workflow', () => {
    const {
      cooking,
      data,
      meal,
      dependencies
    } = setup({ supabase: {} });

    cooking.setCook(1, meal.id);

    const entry = data.cooks[0];

    expect(entry.id).toBe('cook:1');
    expect(entry.instanceId).toBeTruthy();

    dependencies.update.mockClear();

    prompt
      .mockReturnValueOnce('3')
      .mockReturnValueOnce('2');

    cooking.cookDone(1);

    expect(dependencies.runInventoryWorkflow)
      .toHaveBeenCalledExactlyOnceWith(
        'complete_cooking',
        {
          cook: entry,
          medium: 3,
          small: 2
        },
        dependencies.offerMissing
      );

    expect(dependencies.update)
      .not.toHaveBeenCalled();

    expect(meal.portions).toBe(5);
  });
});

describe('ARCH-08: Plan processor', () => {
  test('completes local plans once and releases the processing guard', async () => {
    const {
      processor,
      meal,
      planEntry,
      dependencies
    } = setup();

    await processor.processPlans();

    expect(planEntry.done).toBe(true);
    expect(meal.portions).toBe(1);
    expect(meal.small).toBe(1);

    expect(dependencies.logMove)
      .toHaveBeenCalledTimes(1);

    expect(dependencies.processingRef.current)
      .toBe(false);

    await processor.processPlans();

    expect(meal.portions).toBe(1);

    expect(dependencies.logMove)
      .toHaveBeenCalledTimes(1);

    expect(completeMealPlan)
      .not.toHaveBeenCalled();
  });

  test('skips processing while cloud data or mutation guards block it', async () => {
    const {
      processor,
      dependencies
    } = setup({ supabase: {} });

    dependencies.readyRef.current = false;

    await processor.processPlans();

    expect(completeMealPlan)
      .not.toHaveBeenCalled();

    dependencies.readyRef.current = true;

    for (const guard of [
      'processingRef',
      'mutationRef',
      'pendingAdjustmentRef',
      'fileActionRef',
      'logoutPendingRef'
    ]) {
      dependencies[guard].current = Symbol(guard);

      await processor.processPlans();

      expect(completeMealPlan)
        .not.toHaveBeenCalled();

      dependencies[guard].current = false;
    }

    expect(dependencies.update)
      .not.toHaveBeenCalled();
  });

  test('retries an ambiguous completion with the same plan ID and reconciles confirmed rows', async () => {
    const {
      processor,
      dependencies,
      planEntry,
      scope
    } = setup({ supabase: {} });

    completeMealPlan.mockRejectedValueOnce(
      new Error('Fictional lost response')
    );

    await processor.processPlans();

    expect(
      dependencies.pendingPlansRef.current.has(planEntry.id)
    ).toBe(true);

    expect(dependencies.processingRef.current)
      .toBe(false);

    expect(dependencies.applyConfirmed)
      .not.toHaveBeenCalled();

    completeMealPlan.mockResolvedValueOnce({
      status: 'already_completed',
      meal_id: 'meal-1',
      movement_id: 'movement-1',
      shortfall: 0
    });

    const rows = [{
      id: planEntry.id,
      kind: 'plan',
      data: { done: true }
    }];

    readPlanCompletion.mockResolvedValueOnce({
      rows,
      missing: []
    });

    await processor.processPlans();

    expect(completeMealPlan.mock.calls).toEqual([
      [dependencies.supabase, scope.hid, planEntry.id],
      [dependencies.supabase, scope.hid, planEntry.id]
    ]);

    expect(dependencies.applyConfirmed)
      .toHaveBeenCalledExactlyOnceWith(rows, []);

    expect(dependencies.pendingPlansRef.current.size)
      .toBe(0);

    expect(dependencies.processingRef.current)
      .toBe(false);

    expect(dependencies.adjustmentReadRef.current)
      .toBeNull();

    expect(dependencies.setPlanBusy)
      .toHaveBeenLastCalledWith(false);

    expect(dependencies.update)
      .not.toHaveBeenCalled();
  });

  test('does not apply a late cloud completion after the active scope changes', async () => {
    const {
      processor,
      dependencies
    } = setup({ supabase: {} });

    let resolve;

    completeMealPlan.mockImplementationOnce(() =>
      new Promise(done => {
        resolve = done;
      })
    );

    const pending = processor.processPlans();

    expect(completeMealPlan)
      .toHaveBeenCalledTimes(1);

    dependencies.isCurrentScope
      .mockReturnValue(false);

    const newProcessingToken = Symbol('new-session');

    dependencies.processingRef.current =
      newProcessingToken;

    resolve({
      status: 'completed',
      meal_id: 'meal-1',
      movement_id: 'movement-1',
      shortfall: 0
    });

    await pending;

    expect(readPlanCompletion)
      .not.toHaveBeenCalled();

    expect(dependencies.applyConfirmed)
      .not.toHaveBeenCalled();

    expect(dependencies.setMessage)
      .not.toHaveBeenCalled();

    expect(dependencies.processingRef.current)
      .toBe(newProcessingToken);

    expect(dependencies.setPlanBusy.mock.calls)
      .toEqual([[true]]);
  });
});
