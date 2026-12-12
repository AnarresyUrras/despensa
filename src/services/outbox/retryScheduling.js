import {
  RETRY_POLICY,
  retryDelayMs
} from './operationLifecycle.js';

const blockedOutcomes = new Set([
  'authorization_required',
  'auth_required',
  'conflict',
  'domain_confirmed',
  'domain_review',
  'domain_v2_unavailable',
  'failed',
  'coordination_unavailable',
  'storage_error',
  'inactive'
]);

const runtimeRetryOutcomes = new Set([
  'runtime_error',
  'worker_busy'
]);

// Runtime failures occur outside the persisted operation
// lifecycle, for example during authorization verification.
export function recordRetryCycle(
  previous,
  outcome,
  now = Date.now(),
  jitter = Math.random()
) {
  if (!runtimeRetryOutcomes.has(outcome)) {
    return {
      outcome,
      attempts: 0,
      retryAt: null
    };
  }

  const attempts = previous?.outcome === outcome
    ? previous.attempts + 1
    : 1;

  return {
    outcome,
    attempts,
    retryAt: attempts >= RETRY_POLICY.maxAttempts
      ? null
      : now + retryDelayMs(attempts, jitter)
  };
}

export function nextOutboxWake({
  records = [],
  cycle = null,
  online = true,
  now = Date.now()
} = {}) {
  if (!online) return null;

  if (cycle && blockedOutcomes.has(cycle.outcome)) {
    return null;
  }

  if (
    cycle &&
    runtimeRetryOutcomes.has(cycle.outcome)
  ) {
    return cycle.retryAt === null
      ? null
      : Math.max(0, cycle.retryAt - now);
  }

  // Never schedule a later record ahead of a blocked head.
  const head = records.find(
    record => record.status !== 'completed'
  );

  if (!head) return null;

  switch (head.status) {
    case 'pending':
    case 'processing':
      return 0;

    case 'retry_wait':
      return Number.isSafeInteger(head.nextAttemptAt)
        ? Math.max(0, head.nextAttemptAt - now)
        : null;

    case 'confirmed':
      if (!head.failure) return 0;

      return Number.isSafeInteger(head.nextAttemptAt)
        ? Math.max(0, head.nextAttemptAt - now)
        : null;

    default:
      return null;
  }
}
