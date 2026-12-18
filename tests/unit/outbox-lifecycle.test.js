import {
  describe,
  expect,
  test
} from 'vitest';

import {
  IDBFactory
} from 'fake-indexeddb';

import {
  createInventoryOutboxDraft,
  createOutboxScope
} from '../../src/services/outbox/operationContract.js';

import {
  openOutboxRepository
} from '../../src/services/outbox/outboxRepository.js';

import {
  RETRY_POLICY,
  classifyOutboxError,
  retryDelayMs,
  transitionOperation,
  isDispatchable,
  isReconciliationDue
} from '../../src/services/outbox/operationLifecycle.js';

const NOW = 1797000000000;
const USER = '00000000-0000-4000-8000-000000000001';
const HOUSEHOLD = '00000000-0000-4000-8000-000000000002';
const OPERATION = '00000000-0000-4000-8000-000000000003';

const scope = createOutboxScope(
  'https://fictional.example',
  USER,
  HOUSEHOLD
);

function draft() {
  return createInventoryOutboxDraft(
    scope,
    {
      confirmed: false,
      request: {
        p_household_id: HOUSEHOLD,
        p_operation_id: OPERATION,
        p_item_id: 'fictional-item',
        p_quantity: 'closed',
        p_delta: 2
      }
    },
    NOW
  );
}

function pending() {
  return {
    ...draft(),
    sequence: 1,
    revision: 0,
    status: 'pending',
    attempts: 0,
    reconciliationAttempts: 0,
    updatedAt: NOW,
    nextAttemptAt: null,
    receipt: null,
    failure: null
  };
}

function transition(record, type, fields = {}) {
  return transitionOperation(record, {
    type,
    now: NOW,
    jitter: 1,
    ...fields
  });
}

function processing() {
  return transition(pending(), 'start');
}

function confirmed() {
  return transition(processing(), 'confirm', {
    receipt: {
      replayed: false,
      fictional: true
    }
  });
}

describe('DB-02: Error classification', () => {
  test.each([
    [{ status: 401 }, 'auth'],
    [{ code: 'PGRST301' }, 'auth'],
    [{ status: 429 }, 'transient'],
    [{ status: 503 }, 'transient'],
    [{ code: '40001' }, 'transient'],
    [{ code: '40P01' }, 'transient'],
    [{ code: '55P03' }, 'transient'],
    [{ code: '42501' }, 'permanent'],
    [{ code: '22023' }, 'permanent'],
    [{ code: 'PGRST202' }, 'permanent'],
    [{ status: 403 }, 'permanent'],
    [{ status: 409 }, 'conflict'],
    [{ code: '23505' }, 'conflict'],
    [new TypeError('Network failure'), 'unknown'],
    [null, 'unknown']
  ])('classifies errors conservatively', (error, kind) => {
    expect(classifyOutboxError(error).kind).toBe(kind);
  });

  test('does not persist private server error messages', () => {
    const result = classifyOutboxError({
      code: '22023',
      message: 'private fictional record',
      details: 'private fictional details'
    });

    expect(result).toEqual({
      kind: 'permanent',
      code: 'REQUEST_REJECTED'
    });
  });
});

describe('DB-02: Retry policy', () => {
  test('increases delay exponentially', () => {
    expect(retryDelayMs(1, 1)).toBe(1000);
    expect(retryDelayMs(2, 1)).toBe(2000);
    expect(retryDelayMs(3, 1)).toBe(4000);
  });

  test('bounds exponential delay', () => {
    expect(retryDelayMs(100, 1))
      .toBe(RETRY_POLICY.maxDelayMs);
  });

  test('applies bounded jitter', () => {
    expect(retryDelayMs(1, 0)).toBe(500);
    expect(retryDelayMs(1, 0.5)).toBe(750);
    expect(retryDelayMs(1, 1)).toBe(1000);
  });

  test('respects explicit server retry guidance', () => {
    expect(retryDelayMs(1, 1, 600000))
      .toBe(600000);
  });

  test.each([0, -1, 1.5, NaN, Infinity])(
    'rejects invalid attempt counts',
    value => {
      expect(() => retryDelayMs(value)).toThrow(TypeError);
    }
  );

  test.each([-1, 2, NaN])(
    'rejects invalid jitter',
    value => {
      expect(() => retryDelayMs(1, value)).toThrow(TypeError);
    }
  );
});

describe('BUG-143 compatibility gate outbox preservation', () => {
  test.each([
    ['PT423', 'STORAGE_WRITES_PAUSED'], ['PT426', 'STORAGE_SCHEMA_UNSUPPORTED']
  ])('retains the original operation and retries without treating %s as a discardable conflict', (code, failureCode) => {
    const original = processing();
    const rejected = transition(original, 'reject', { error: { code } });
    expect(rejected.status).toBe('retry_wait');
    expect(rejected.failure).toMatchObject({ kind: 'unknown', code: failureCode });
    expect(rejected.operationId).toBe(original.operationId);
    expect(rejected.payload).toEqual(original.payload);
    expect(rejected.receipt).toBeNull();
  });
});

describe('DB-02: Operation lifecycle', () => {
  test('starts a pending operation without changing its identity', () => {
    const original = pending();
    const next = transition(original, 'start');

    expect(next.status).toBe('processing');
    expect(next.attempts).toBe(1);
    expect(next.revision).toBe(1);
    expect(next.operationId).toBe(original.operationId);
    expect(next.payload).toEqual(original.payload);
    expect(original.status).toBe('pending');
  });

  test('schedules a temporary failure', () => {
    const next = transition(processing(), 'reject', {
      error: { status: 503 }
    });

    expect(next.status).toBe('retry_wait');
    expect(next.nextAttemptAt).toBe(NOW + 1000);
    expect(isDispatchable(next, NOW)).toBe(false);
    expect(isDispatchable(next, NOW + 1000)).toBe(true);
  });

  test('rejects dispatch before the retry is due', () => {
    const waiting = transition(processing(), 'reject', {
      error: { status: 503 }
    });

    expect(() => transition(waiting, 'start'))
      .toThrow('not due');
  });

  test('retries an interrupted operation using the original UUID', () => {
    const original = processing();

    const recovered = transition(original, 'recover');

    expect(recovered.status).toBe('retry_wait');
    expect(recovered.failure.code)
      .toBe('INTERRUPTED_PROCESSING');

    const resumed = transition(recovered, 'start', {
      now: NOW + 1000
    });

    expect(resumed.operationId).toBe(original.operationId);
    expect(resumed.payload).toEqual(original.payload);
    expect(resumed.attempts).toBe(2);
  });

  test('pauses dispatch on authentication failure', () => {
    const paused = transition(processing(), 'reject', {
      error: { status: 401 }
    });

    expect(paused.status).toBe('auth_required');
    expect(isDispatchable(paused, NOW)).toBe(false);

    const resumed = transition(paused, 'resume_auth');

    expect(resumed.status).toBe('pending');
    expect(resumed.operationId).toBe(OPERATION);
  });

  test('retains conflicts for explicit resolution', () => {
    const conflict = transition(processing(), 'reject', {
      error: { status: 409 }
    });

    expect(conflict.status).toBe('conflict');
    expect(conflict.nextAttemptAt).toBeNull();

    expect(() => transition(conflict, 'retry')).toThrow();
  });

  test('does not automatically retry permanent failures', () => {
    const failed = transition(processing(), 'reject', {
      error: { code: '42501' }
    });

    expect(failed.status).toBe('failed');
    expect(isDispatchable(failed, NOW)).toBe(false);

    expect(() => transition(failed, 'retry'))
      .toThrow('explicit resolution');
  });

  test('retains the operation when its retry budget is exhausted', () => {
    const record = {
      ...processing(),
      attempts: RETRY_POLICY.maxAttempts
    };

    const failed = transition(record, 'reject', {
      error: { status: 503 }
    });

    expect(failed.status).toBe('failed');
    expect(failed.failure.exhausted).toBe(true);
    expect(failed.nextAttemptAt).toBeNull();
    expect(failed.payload).toEqual(record.payload);

    const retried = transition(failed, 'retry');

    expect(retried.status).toBe('pending');
    expect(retried.attempts).toBe(0);
    expect(retried.operationId).toBe(OPERATION);
  });

  test('persists confirmation before completion', () => {
    const record = confirmed();

    expect(record.status).toBe('confirmed');
    expect(record.receipt).toEqual({
      replayed: false,
      fictional: true
    });

    expect(isDispatchable(record, NOW)).toBe(false);
    expect(isReconciliationDue(record, NOW)).toBe(true);

    const completed = transition(record, 'complete');

    expect(completed.status).toBe('completed');
    expect(completed.receipt).toEqual(record.receipt);
  });

  test('rejects an empty confirmation receipt', () => {
    expect(() => transition(processing(), 'confirm', {
      receipt: {}
    })).toThrow(TypeError);
  });

  test('cannot complete an unconfirmed operation', () => {
    expect(() => transition(processing(), 'complete'))
      .toThrow();
  });

  test('never dispatches a confirmed operation again', () => {
    expect(() => transition(confirmed(), 'start'))
      .toThrow();

    expect(() => transition(confirmed(), 'retry'))
      .toThrow();
  });

  test('reconciliation failure preserves confirmation', () => {
    const original = confirmed();

    const next = transition(original, 'reconcile_failed', {
      error: { status: 503 }
    });

    expect(next.status).toBe('confirmed');
    expect(next.receipt).toEqual(original.receipt);
    expect(next.attempts).toBe(original.attempts);
    expect(next.reconciliationAttempts).toBe(1);
    expect(next.nextAttemptAt).toBe(NOW + 1000);
    expect(isDispatchable(next, NOW + 1000)).toBe(false);
    expect(isReconciliationDue(next, NOW)).toBe(false);
    expect(isReconciliationDue(next, NOW + 1000)).toBe(true);
  });

  test('reconciliation has an independent retry budget', () => {
    const record = {
      ...confirmed(),
      reconciliationAttempts: RETRY_POLICY.maxAttempts - 1
    };

    const next = transition(record, 'reconcile_failed', {
      error: { status: 503 }
    });

    expect(next.status).toBe('confirmed');
    expect(next.failure.exhausted).toBe(true);
    expect(next.nextAttemptAt).toBeNull();
    expect(isReconciliationDue(next, NOW)).toBe(false);

    const retried = transition(
      next,
      'retry_reconciliation'
    );

    expect(retried.status).toBe('confirmed');
    expect(retried.reconciliationAttempts).toBe(0);
    expect(isReconciliationDue(retried, NOW)).toBe(true);
    expect(isDispatchable(retried, NOW)).toBe(false);
  });

  test('expired authentication does not erase confirmation', () => {
    const record = confirmed();

    const paused = transition(record, 'reconcile_failed', {
      error: { status: 401 }
    });

    expect(paused.status).toBe('confirmed');
    expect(paused.receipt).toEqual(record.receipt);
    expect(isReconciliationDue(paused, NOW)).toBe(false);

    const resumed = transition(
      paused,
      'retry_reconciliation'
    );

    expect(isReconciliationDue(resumed, NOW)).toBe(true);
  });

  test('completed operations cannot be restarted', () => {
    const completed = transition(confirmed(), 'complete');

    expect(() => transition(completed, 'start')).toThrow();
    expect(() => transition(completed, 'retry')).toThrow();
    expect(isDispatchable(completed, NOW)).toBe(false);
  });

  test('rejects unsupported events', () => {
    expect(() => transition(pending(), 'overwrite'))
      .toThrow(TypeError);
  });

  test('updatedAt does not move backwards', () => {
    const next = transition(pending(), 'start', {
      now: NOW - 100
    });

    expect(next.updatedAt).toBe(NOW);
  });
});

describe('DB-02: Persisted lifecycle transitions', () => {
  test('persists a lifecycle transition across reopening', async () => {
    const factory = new IDBFactory();

    const first = await openOutboxRepository({
      factory,
      databaseName: 'fictional-lifecycle'
    });

    let expected;

    try {
      const record = await first.enqueue(draft());

      expected = await first.transition(
        scope,
        OPERATION,
        record.revision,
        {
          type: 'start',
          now: NOW
        }
      );
    } finally {
      first.close();
    }

    const second = await openOutboxRepository({
      factory,
      databaseName: 'fictional-lifecycle'
    });

    try {
      expect(await second.get(scope, OPERATION))
        .toEqual(expected);

      const recovered = await second.transition(
        scope,
        OPERATION,
        expected.revision,
        {
          type: 'recover',
          now: NOW,
          jitter: 1
        }
      );

      expect(recovered.status).toBe('retry_wait');
      expect(recovered.revision).toBe(2);
    } finally {
      second.close();
    }
  });

  test('rejects stale transitions from another connection', async () => {
    const factory = new IDBFactory();

    const options = {
      factory,
      databaseName: 'fictional-concurrent-lifecycle'
    };

    const first = await openOutboxRepository(options);
    const second = await openOutboxRepository(options);

    try {
      const record = await first.enqueue(draft());

      const results = await Promise.allSettled([
        first.transition(
          scope,
          OPERATION,
          record.revision,
          { type: 'start', now: NOW }
        ),
        second.transition(
          scope,
          OPERATION,
          record.revision,
          { type: 'start', now: NOW }
        )
      ]);

      expect(
        results.filter(result => result.status === 'fulfilled')
      ).toHaveLength(1);

      expect(
        results.filter(result => result.status === 'rejected')
      ).toHaveLength(1);

      const saved = await first.get(scope, OPERATION);

      expect(saved.status).toBe('processing');
      expect(saved.revision).toBe(1);
      expect(saved.attempts).toBe(1);
    } finally {
      first.close();
      second.close();
    }
  });

  test('does not transition another user operation', async () => {
    const repository = await openOutboxRepository({
      factory: new IDBFactory()
    });

    try {
      const original = await repository.enqueue(draft());

      const otherScope = createOutboxScope(
        scope.projectScope,
        '00000000-0000-4000-8000-000000000004',
        HOUSEHOLD
      );

      await expect(
        repository.transition(
          otherScope,
          OPERATION,
          0,
          { type: 'start', now: NOW }
        )
      ).rejects.toThrow('not found');

      expect(await repository.get(scope, OPERATION))
        .toEqual(original);
    } finally {
      repository.close();
    }
  });

  test('duplicate enqueue does not reset lifecycle state', async () => {
    const repository = await openOutboxRepository({
      factory: new IDBFactory()
    });

    try {
      const original = await repository.enqueue(draft());

      const started = await repository.transition(
        scope,
        OPERATION,
        original.revision,
        { type: 'start', now: NOW }
      );

      expect(await repository.enqueue(draft()))
        .toEqual(started);
    } finally {
      repository.close();
    }
  });

  test('preserves a confirmed receipt across reopening', async () => {
    const factory = new IDBFactory();

    const options = {
      factory,
      databaseName: 'fictional-confirmed-recovery'
    };

    const first = await openOutboxRepository(options);

    let expected;

    try {
      const original = await first.enqueue(draft());

      const started = await first.transition(
        scope,
        OPERATION,
        original.revision,
        { type: 'start', now: NOW }
      );

      expected = await first.transition(
        scope,
        OPERATION,
        started.revision,
        {
          type: 'confirm',
          now: NOW,
          receipt: { fictional: true }
        }
      );
    } finally {
      first.close();
    }

    const second = await openOutboxRepository(options);

    try {
      const recovered = await second.get(scope, OPERATION);

      expect(recovered).toEqual(expected);
      expect(isDispatchable(recovered, NOW)).toBe(false);
      expect(isReconciliationDue(recovered, NOW)).toBe(true);
    } finally {
      second.close();
    }
  });
});
