import {
  describe,
  expect,
  test,
  vi
} from 'vitest';

import {
  createDurablePlanProcessor, readPlanAutomaticFrom
} from '../../src/features/meal-planning/durablePlanProcessor.js';

import {
  createInventoryWorkflow
} from '../../src/services/inventoryWorkflows.js';

import {
  createInventoryOutboxDraft,
  createOutboxScope,
  outboxScopeKey
} from '../../src/services/outbox/operationContract.js';

import {
  submitOutboxOperation
} from '../../src/services/outbox/operationExecutor.js';

const USER = '00000000-0000-4000-8000-000000000001';
const HOUSEHOLD = '00000000-0000-4000-8000-000000000002';

const scope = createOutboxScope(
  'https://fictional.example',
  USER,
  HOUSEHOLD
);

const NOW = Date.parse('2026-12-11T12:00:00Z');

function plan(date, done = false) {
  return {
    id: 'plan:' + date,
    date,
    mealId: 'fictional-meal',
    mealName: 'Fictional meal',
    portions: 2,
    done
  };
}

function fixture(plans = []) {
  const refs = {
    readyRef: { current: true },
    processingRef: { current: false },
    mutationRef: { current: null },
    pendingAdjustmentRef: { current: null },
    fileActionRef: { current: null },
    logoutPendingRef: { current: false }
  };

  const rows = plans.map(data => ({
    id: data.id,
    kind: 'plan',
    data
  }));

  const deps = {
    ...refs,
    captureScope: () => scope,
    isCurrentScope: vi.fn(() => true),
    getConfirmedRows: vi.fn(() => rows),
    runInventoryWorkflow: vi.fn(async () => true),
    update: vi.fn(async () => true),
    setMessage: vi.fn(),
    clock: () => NOW
  };

  return {
    deps,
    rows,
    processor: createDurablePlanProcessor(deps)
  };
}

describe('DB-02: Durable meal plan scheduler', () => {
  test('selects the oldest overdue plan first', async () => {
    const oldest = plan('2026-12-09');

    const f = fixture([
      plan('2026-12-10'),
      oldest,
      plan('2026-12-11')
    ]);

    await f.processor.processPlans();

    expect(
      f.deps.runInventoryWorkflow
    ).toHaveBeenCalledExactlyOnceWith(
      'complete_outbox_meal_plan',
      {
        planId: oldest.id,
        expected: oldest
      },
      expect.any(Function)
    );
  });

  test('does not process a plan scheduled for today', async () => {
    const f = fixture([
      plan('2026-12-11'),
      plan('2026-12-12')
    ]);

    await f.processor.processPlans();

    expect(f.deps.runInventoryWorkflow)
      .not.toHaveBeenCalled();
  });

  test('does not repeat a completed plan', async () => {
    const f = fixture([
      plan('2026-12-10', true)
    ]);

    await f.processor.processPlans();

    expect(f.deps.runInventoryWorkflow)
      .not.toHaveBeenCalled();
  });

  test.each([
    'processingRef',
    'mutationRef',
    'pendingAdjustmentRef',
    'fileActionRef',
    'logoutPendingRef'
  ])('does not bypass an active operation: %s', async key => {
    const f = fixture([
      plan('2026-12-10')
    ]);

    f.deps[key].current = true;

    await f.processor.processPlans();

    expect(f.deps.runInventoryWorkflow)
      .not.toHaveBeenCalled();

    expect(f.deps.update)
      .not.toHaveBeenCalled();
  });

  test('requires a verified cloud snapshot', async () => {
    const f = fixture([
      plan('2026-12-10')
    ]);

    f.deps.getConfirmedRows.mockReturnValue(null);

    await f.processor.processPlans();

    expect(f.deps.runInventoryWorkflow)
      .not.toHaveBeenCalled();
  });

  test('retains the original plan snapshot', async () => {
    const original = plan('2026-12-10');

    const f = fixture([original]);

    await f.processor.processPlans();

    original.portions = 10;

    const payload =
      f.deps.runInventoryWorkflow.mock.calls[0][1];

    expect(payload.expected.portions).toBe(2);
  });

  test('uses the Berlin calendar day', async () => {
    const f = fixture([
      plan('2026-12-10')
    ]);

    const processor = createDurablePlanProcessor({
      ...f.deps,
      clock: () => Date.parse(
        '2026-12-10T23:30:00Z'
      )
    });

    await processor.processPlans();

    expect(f.deps.runInventoryWorkflow)
      .toHaveBeenCalledTimes(1);
  });

  test('v2 skips pre-activation plans and completes the first eligible Berlin day', async () => {
    const eligible = plan('2026-12-10');
    const f = fixture([plan('2026-12-02'), eligible, plan('2026-12-11')]);
    await createDurablePlanProcessor({ ...f.deps, normalized: true, getAutomaticFrom: async () => '2026-12-10' }).processPlans();
    expect(f.deps.runInventoryWorkflow).toHaveBeenCalledExactlyOnceWith(
      'complete_normalized_dated_meal_plan', { planId: eligible.id, expected: eligible }, expect.any(Function)
    );
  });

  test('v2 cannot deduct when the server cutoff is unavailable', async () => {
    const f = fixture([plan('2026-12-10')]);
    await createDurablePlanProcessor({ ...f.deps, normalized: true, getAutomaticFrom: async () => null }).processPlans();
    expect(f.deps.runInventoryWorkflow).not.toHaveBeenCalled();
  });

  test('shares an authenticated cutoff read and retries a failed RPC', async () => {
    const client = { rpc: vi.fn().mockResolvedValueOnce({ error: { code: 'offline' } }).mockResolvedValue({ data: '2026-12-10' }) };
    await expect(readPlanAutomaticFrom(client)).resolves.toBeNull();
    await expect(Promise.all([readPlanAutomaticFrom(client), readPlanAutomaticFrom(client)]))
      .resolves.toEqual(['2026-12-10', '2026-12-10']);
    expect(client.rpc).toHaveBeenCalledTimes(2);
  });

  test('v2 cleans only expired completed snapshots using the durable RPC', async () => {
    const expired = plan('2026-09-01', true);
    const f = fixture([expired, plan('2026-10-12', true), plan('2026-09-02'), plan('2026-12-12')]);
    await createDurablePlanProcessor({ ...f.deps, normalized: true }).processPlans();
    expect(f.deps.runInventoryWorkflow).toHaveBeenCalledOnce();
    expect(f.deps.runInventoryWorkflow).toHaveBeenCalledWith(
      'clear_normalized_meal_plan_history', { entries: [expired] }
    );
    expect(f.deps.update).not.toHaveBeenCalled();
  });

  test('cleans up only completed plans older than 60 days', async () => {
    const expired = plan('2026-09-01', true);
    const recent = plan('2026-12-10', true);
    const future = plan('2026-12-12');

    const f = fixture([
      expired, recent, future
    ]);

    await f.processor.processPlans();

    expect(f.deps.update)
      .toHaveBeenCalledTimes(1);

    const mutator =
      f.deps.update.mock.calls[0][0];

    const data = {
      plan: [expired, recent, future]
    };

    mutator(data);

    expect(data.plan).toEqual([
      recent, future
    ]);

    expect(f.deps.runInventoryWorkflow)
      .not.toHaveBeenCalled();
  });

  test('reports insufficient portions only after completion', async () => {
    const f = fixture([
      plan('2026-12-10')
    ]);

    await f.processor.processPlans();

    const callback =
      f.deps.runInventoryWorkflow.mock.calls[0][2];

    expect(f.deps.setMessage)
      .not.toHaveBeenCalled();

    callback({
      status: 'superseded',
      shortfall: null
    });

    expect(f.deps.setMessage)
      .not.toHaveBeenCalled();

    callback({
      status: 'completed',
      shortfall: 1
    });

    expect(f.deps.setMessage)
      .toHaveBeenCalledTimes(1);
  });
});

describe('DB-02: Meal plan execution adapter', () => {
  function operationFixture() {
    const expected = plan('2026-12-10');

    const operation = createInventoryWorkflow(
      HOUSEHOLD,
      'complete_outbox_meal_plan',
      {
        planId: expected.id,
        expected
      }
    );

    const draft = createInventoryOutboxDraft(
      scope,
      operation,
      NOW
    );

    const record = {
      ...draft,
      scopeKey: outboxScopeKey(scope),
      status: 'processing'
    };

    const receipt = {
      action: 'complete_outbox_meal_plan',
      status: 'completed',
      meal_id: expected.mealId,
      movement_id: 'plan-op:fictional',
      shortfall: 0,
      replayed: false,
      used: [],
      missing: [],
      records: [
        { id: expected.id, kind: 'plan' },
        { id: expected.mealId, kind: 'meal' },
        { id: 'plan-op:fictional', kind: 'log' }
      ]
    };

    const client = {
      rpc: vi.fn(async () => ({
        data: receipt,
        error: null
      }))
    };

    const context = {
      scope,
      client,
      isCurrent: () => true
    };

    return {
      record,
      receipt,
      client,
      context
    };
  }

  test('pins v2 automatic completion to its plan, meal and movement', async () => {
    const expected = plan('2026-12-10');
    const action = 'complete_normalized_dated_meal_plan';
    const operation = createInventoryWorkflow(HOUSEHOLD, action, { planId: expected.id, expected });
    const record = { ...createInventoryOutboxDraft(scope, operation, NOW), scopeKey: outboxScopeKey(scope), status: 'processing' };
    const movement = 'plan-op:00000000-0000-4000-8000-000000000003';
    const data = { action, replayed: false, status: 'completed', meal_id: expected.mealId,
      shortfall: 1, movement_id: movement, records: [
        { id: expected.id, kind: 'plan' }, { id: expected.mealId, kind: 'meal' }, { id: movement, kind: 'log' }
      ] };
    const client = { rpc: vi.fn().mockResolvedValue({ data, error: null }) };
    const context = { scope, client, isCurrent: () => true };
    await expect(submitOutboxOperation(context, record)).resolves.toEqual(data);
    data.records[1] = { id: 'another-meal', kind: 'meal' };
    await expect(submitOutboxOperation(context, record)).rejects.toThrow('Receipt records do not match request');
  });

  test('sends a stable operation ID through the outbox', async () => {
    const f = operationFixture();

    expect(await submitOutboxOperation(
      f.context,
      f.record
    )).toEqual(f.receipt);

    expect(f.client.rpc)
      .toHaveBeenCalledExactlyOnceWith(
        'complete_outbox_meal_plan',
        f.record.payload.request
      );
  });

  test('accepts a superseded automatic intention', async () => {
    const f = operationFixture();

    const receipt = {
      ...f.receipt,
      status: 'superseded',
      meal_id: null,
      movement_id: null,
      shortfall: null,
      records: [f.receipt.records[0]]
    };

    f.client.rpc.mockResolvedValue({
      data: receipt,
      error: null
    });

    expect(await submitOutboxOperation(
      f.context,
      f.record
    )).toEqual(receipt);
  });

  test('rejects unrelated records in a receipt', async () => {
    const f = operationFixture();

    f.receipt.records.push({
      id: 'unrelated-plan',
      kind: 'plan'
    });

    await expect(submitOutboxOperation(
      f.context,
      f.record
    )).rejects.toThrow('Invalid meal plan receipt records');
  });
});
