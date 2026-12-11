import {
  describe,
  expect,
  test
} from 'vitest';

import {
  nextOutboxWake,
  recordRetryCycle
} from '../../src/services/outbox/retryScheduling.js';

import {
  RETRY_POLICY
} from '../../src/services/outbox/operationLifecycle.js';

const NOW = 1797000000000;

function wake(records, options = {}) {
  return nextOutboxWake({
    records,
    now: NOW,
    ...options
  });
}

describe('DB-02: Automatic retry scheduling', () => {
  test('does not schedule an empty queue', () => {
    expect(wake([])).toBeNull();
  });

  test('does not schedule completed operations', () => {
    expect(wake([
      { status: 'completed' }
    ])).toBeNull();
  });

  test.each([
    'pending',
    'processing'
  ])('immediately schedules %s operations', status => {
    expect(wake([{ status }])).toBe(0);
  });

  test('honors persisted retry timestamps', () => {
    expect(wake([{
      status: 'retry_wait',
      nextAttemptAt: NOW + 15000
    }])).toBe(15000);
  });

  test('immediately schedules an overdue retry', () => {
    expect(wake([{
      status: 'retry_wait',
      nextAttemptAt: NOW - 1000
    }])).toBe(0);
  });

  test('does not dispatch another RPC for a confirmed record', () => {
    // The worker interprets a confirmed record as
    // reconciliation work, not submission work.
    expect(wake([{
      status: 'confirmed',
      failure: null
    }])).toBe(0);
  });

  test('honors reconciliation backoff', () => {
    expect(wake([{
      status: 'confirmed',
      failure: { kind: 'transient' },
      nextAttemptAt: NOW + 2000
    }])).toBe(2000);
  });

  test('does not retry exhausted reconciliation', () => {
    expect(wake([{
      status: 'confirmed',
      failure: {
        kind: 'transient',
        exhausted: true
      },
      nextAttemptAt: null
    }])).toBeNull();
  });

  test.each([
    'auth_required',
    'conflict',
    'failed'
  ])('does not bypass a blocked %s head', status => {
    expect(wake([
      { status },
      { status: 'pending' }
    ])).toBeNull();
  });

  test.each([
    'authorization_required',
    'coordination_unavailable',
    'storage_error'
  ])('does not automatically retry %s', outcome => {
    expect(wake(
      [{ status: 'pending' }],
      { cycle: { outcome } }
    )).toBeNull();
  });

  test('does not schedule network activity while offline', () => {
    expect(wake(
      [{ status: 'pending' }],
      { online: false }
    )).toBeNull();
  });

  test('backs off before RPC submission on runtime failure', () => {
    const cycle = recordRetryCycle(
      null, 'runtime_error', NOW, 1
    );

    expect(cycle.attempts).toBe(1);

    expect(wake(
      [{ status: 'pending' }],
      { cycle }
    )).toBe(1000);
  });

  test('increases delay after repeated runtime failure', () => {
    const first = recordRetryCycle(
      null, 'runtime_error', NOW, 1
    );

    const second = recordRetryCycle(
      first, 'runtime_error', NOW, 1
    );

    expect(second.attempts).toBe(2);

    expect(wake(
      [{ status: 'pending' }],
      { cycle: second }
    )).toBe(2000);
  });

  test('does not spin while another tab holds the lock', () => {
    const cycle = recordRetryCycle(
      null, 'worker_busy', NOW, 1
    );

    expect(wake(
      [{ status: 'pending' }],
      { cycle }
    )).toBe(1000);
  });

  test('stops automatic retries at the runtime limit', () => {
    let cycle = null;

    for (
      let index = 0;
      index < RETRY_POLICY.maxAttempts;
      index++
    ) {
      cycle = recordRetryCycle(
        cycle,
        'runtime_error',
        NOW,
        1
      );
    }

    expect(cycle.attempts)
      .toBe(RETRY_POLICY.maxAttempts);

    expect(cycle.retryAt).toBeNull();

    expect(wake(
      [{ status: 'pending' }],
      { cycle }
    )).toBeNull();
  });

  test('resets the runtime counter after progress', () => {
    const failure = recordRetryCycle(
      null, 'runtime_error', NOW, 1
    );

    const progress = recordRetryCycle(
      failure, 'confirmed', NOW, 1
    );

    expect(progress.attempts).toBe(0);

    const later = recordRetryCycle(
      progress, 'runtime_error', NOW, 1
    );

    expect(later.attempts).toBe(1);
  });

  test('does not extend the delay when inspected again', () => {
    const cycle = recordRetryCycle(
      null, 'runtime_error', NOW, 1
    );

    expect(wake([], {
      cycle,
      now: NOW + 750
    })).toBe(250);

    expect(wake([], {
      cycle,
      now: NOW + 1000
    })).toBe(0);
  });
});
