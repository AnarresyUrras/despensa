import {
  cloneOperationPayload
} from './operationContract.js';

export const RETRY_POLICY = Object.freeze({
  maxAttempts: 8,
  baseDelayMs: 1000,
  maxDelayMs: 300000
});

const retryableKinds = new Set([
  'transient',
  'unknown'
]);

const authCodes = new Set([
  'PGRST301',
  'PGRST302',
  'PGRST303'
]);

const transientCodes = new Set([
  '40001',
  '40P01',
  '55P03',
  '57014',
  '53300',
  '57P01',
  '57P02',
  '57P03',
  'PGRST000',
  'PGRST001',
  'PGRST002',
  'PGRST003',
  '08000',
  '08001',
  '08003',
  '08006'
]);

const permanentCodes = new Set([
  '22023',
  '22P02',
  '23502',
  '23503',
  '23514',
  '42501',
  'P0002',
  'PGRST202',
  'PGRST204',
  '42883'
]);

function safeInteger(value, field) {
  if (
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    throw new TypeError('Invalid ' + field);
  }

  return value;
}

// Persist structured categories, not raw server messages.
// Error messages can contain private application data.
export function classifyOutboxError(error) {
  const code = error?.code;

  const rawStatus = error?.status ?? error?.statusCode;

  const status =
    typeof rawStatus === 'number' ||
    typeof rawStatus === 'string'
      ? Number(rawStatus)
      : 0;

  if (status === 401 || authCodes.has(code)) {
    return { kind: 'auth', code: 'AUTH_REQUIRED' };
  }

  if (
    transientCodes.has(code) ||
    status === 408 ||
    status === 429 ||
    (status >= 500 && status <= 599)
  ) {
    return { kind: 'transient', code: 'TEMPORARY_FAILURE' };
  }

  if (
    code === 'PT409' ||
    code === '23505' ||
    status === 409
  ) {
    return { kind: 'conflict', code: 'CONFLICT' };
  }

  if (
    permanentCodes.has(code) ||
    [400, 403, 404, 405, 422].includes(status)
  ) {
    return { kind: 'permanent', code: 'REQUEST_REJECTED' };
  }

  // Unknown transport outcomes are not evidence that
  // the server rejected or rolled back the operation.
  return { kind: 'unknown', code: 'UNCONFIRMED_OUTCOME' };
}

export function retryDelayMs(
  attempt,
  jitter = Math.random(),
  retryAfterMs = 0
) {
  safeInteger(attempt, 'attempt');
  safeInteger(retryAfterMs, 'retry guidance');

  if (attempt === 0) {
    throw new TypeError('Attempt must be positive');
  }

  if (
    !Number.isFinite(jitter) ||
    jitter < 0 ||
    jitter > 1
  ) {
    throw new TypeError('Invalid jitter');
  }

  const exponent = Math.min(attempt - 1, 20);

  const exponential = Math.min(
    RETRY_POLICY.maxDelayMs,
    RETRY_POLICY.baseDelayMs * 2 ** exponent
  );

  const delay = Math.round(
    exponential * (0.5 + jitter * 0.5)
  );

  // Explicit server retry guidance may exceed our
  // normal exponential backoff cap.
  return Math.max(delay, retryAfterMs);
}

function nextRetryAt(now, attempt, event) {
  const delay = retryDelayMs(
    attempt,
    event.jitter,
    event.retryAfterMs ?? 0
  );

  return Math.min(
    Number.MAX_SAFE_INTEGER,
    now + delay
  );
}

function retryFailure(failure, attempts) {
  return {
    ...failure,
    exhausted: attempts >= RETRY_POLICY.maxAttempts
  };
}

function requireStatus(record, ...allowed) {
  if (!allowed.includes(record.status)) {
    throw new Error(
      'Invalid outbox state transition: ' + record.status
    );
  }
}

function requireDue(record, now) {
  if (
    record.nextAttemptAt !== null &&
    record.nextAttemptAt > now
  ) {
    throw new Error('Outbox retry is not due');
  }
}

function requireReceipt(value) {
  const receipt = cloneOperationPayload(value);

  if (
    !receipt ||
    typeof receipt !== 'object' ||
    Array.isArray(receipt) ||
    Object.keys(receipt).length === 0
  ) {
    throw new TypeError('Invalid operation receipt');
  }

  return receipt;
}

function submissionFailure(record, event, now, failure) {
  if (failure.kind === 'auth') {
    return {
      status: 'auth_required',
      failure,
      nextAttemptAt: null
    };
  }

  if (failure.kind === 'conflict') {
    return {
      status: 'conflict',
      failure,
      nextAttemptAt: null
    };
  }

  if (!retryableKinds.has(failure.kind)) {
    return {
      status: 'failed',
      failure,
      nextAttemptAt: null
    };
  }

  const result = retryFailure(failure, record.attempts);

  return {
    status: result.exhausted ? 'failed' : 'retry_wait',
    failure: result,
    nextAttemptAt: result.exhausted
      ? null
      : nextRetryAt(now, record.attempts, event)
  };
}

export function isDispatchable(record, now = Date.now()) {
  safeInteger(now, 'timestamp');

  if (record.status === 'pending') {
    return true;
  }

  return record.status === 'retry_wait' &&
    Number.isSafeInteger(record.nextAttemptAt) &&
    record.nextAttemptAt <= now;
}

export function isReconciliationDue(
  record,
  now = Date.now()
) {
  safeInteger(now, 'timestamp');

  if (record.status !== 'confirmed') {
    return false;
  }

  if (!record.failure) {
    return true;
  }

  return Number.isSafeInteger(record.nextAttemptAt) &&
    record.nextAttemptAt <= now;
}

export function transitionOperation(record, event) {
  const now = safeInteger(
    event?.now ?? Date.now(),
    'timestamp'
  );

  safeInteger(record.revision, 'revision');
  safeInteger(record.attempts, 'attempts');
  safeInteger(
    record.reconciliationAttempts,
    'reconciliation attempts'
  );

  let changes;

  switch (event?.type) {
    case 'domain_reconcile': {
      // A server-verified legacy intent is not a v2 mutation receipt.
      // Keep both outcomes durable and non-dispatchable until the
      // versioned read/review flow can safely resolve them.
      requireStatus(record, 'pending', 'processing', 'retry_wait',
        'auth_required', 'conflict', 'failed', 'confirmed', 'domain_review');
      const decision = event.decision;
      if (record.schemaVersion !== 1 || decision?.domainVersion !== 2 ||
        decision.householdId !== record.householdId ||
        decision.operationId !== record.operationId ||
        !['committed', 'review_required'].includes(decision.status)) {
        throw new TypeError('Invalid domain reconciliation decision');
      }
      if (decision.status === 'committed') {
        changes = {
          status: 'domain_confirmed',
          domainConfirmation: cloneOperationPayload(decision),
          failure: null,
          nextAttemptAt: null
        };
      } else {
        if (record.receipt || record.status === 'confirmed' ||
          !['receipt_not_found', 'unverified_ledger_contract'].includes(decision.reason)) {
          throw new Error('Cannot downgrade a confirmed or invalid operation');
        }
        changes = {
          status: 'domain_review',
          failure: { kind: 'domain_review', code: 'DOMAIN_REVIEW_REQUIRED' },
          nextAttemptAt: null
        };
      }
      break;
    }

    case 'start': {
      requireStatus(record, 'pending', 'retry_wait');
      requireDue(record, now);

      if (!isDispatchable(record, now)) {
        throw new Error('Operation cannot be dispatched');
      }

      if (record.attempts >= RETRY_POLICY.maxAttempts) {
        throw new Error('Retry budget exhausted');
      }

      changes = {
        status: 'processing',
        attempts: record.attempts + 1,
        nextAttemptAt: null,
        failure: null
      };

      break;
    }

    case 'recover': {
      // Only a worker holding exclusive ownership may
      // recover an interrupted processing operation.
      requireStatus(record, 'processing');

      changes = submissionFailure(
        record,
        event,
        now,
        {
          kind: 'unknown',
          code: 'INTERRUPTED_PROCESSING'
        }
      );

      break;
    }

    case 'reject': {
      requireStatus(record, 'processing');

      changes = submissionFailure(
        record,
        event,
        now,
        classifyOutboxError(event.error)
      );

      break;
    }

    case 'confirm': {
      requireStatus(record, 'processing');

      changes = {
        status: 'confirmed',
        receipt: requireReceipt(event.receipt),
        failure: null,
        nextAttemptAt: null
      };

      break;
    }

    case 'reconcile_failed': {
      requireStatus(record, 'confirmed');

      if (!isReconciliationDue(record, now)) {
        throw new Error('Reconciliation is not due');
      }

      const attempts =
        record.reconciliationAttempts + 1;

      const failure = classifyOutboxError(event.error);

      const retryable =
        retryableKinds.has(failure.kind) &&
        attempts < RETRY_POLICY.maxAttempts;

      changes = {
        reconciliationAttempts: attempts,
        failure: {
          ...failure,
          exhausted:
            retryableKinds.has(failure.kind) &&
            attempts >= RETRY_POLICY.maxAttempts
        },
        nextAttemptAt: retryable
          ? nextRetryAt(now, attempts, event)
          : null
      };

      // Do not change confirmed to pending or processing.
      break;
    }

    case 'domain_archive': {
      requireStatus(record, 'domain_review');
      const decision = event.decision;
      if (record.schemaVersion !== 1 || record.receipt || record.domainConfirmation ||
          decision?.status !== 'review_required' || decision.reason !== 'receipt_not_found' ||
          decision.domainVersion !== 2 || decision.householdId !== record.householdId ||
          decision.operationId !== record.operationId) {
        throw new TypeError('Invalid domain archival evidence');
      }
      // Explicit cancellation of a legacy intent, not a successful mutation.
      // Keep the original payload and local attachments for manual recovery.
      changes = { status: 'completed', failure: null, nextAttemptAt: null,
        domainResolution: { status: 'archived', decision: cloneOperationPayload(decision), archivedAt: now } };
      break;
    }

    case 'domain_complete': {
      requireStatus(record, 'domain_confirmed');
      const decision = event.decision;
      if (record.domainConfirmation?.status !== 'committed' ||
          decision?.status !== 'committed' || decision.domainVersion !== 2 ||
          decision.householdId !== record.householdId || decision.operationId !== record.operationId ||
          record.domainConfirmation.householdId !== record.householdId ||
          record.domainConfirmation.operationId !== record.operationId ||
          record.domainConfirmation.domainVersion !== 2) {
        throw new TypeError('Invalid domain completion evidence');
      }
      changes = { status: 'completed', failure: null, nextAttemptAt: null };
      break;
    }

    case 'complete': {
      requireStatus(record, 'confirmed');

      changes = {
        status: 'completed',
        failure: null,
        nextAttemptAt: null
      };

      break;
    }

    case 'resume_auth': {
      requireStatus(record, 'auth_required');

      // The caller must verify the original identity.
      changes = {
        status: 'pending',
        attempts: 0,
        failure: null,
        nextAttemptAt: null
      };

      break;
    }

    case 'retry': {
      requireStatus(record, 'retry_wait', 'failed');

      if (!retryableKinds.has(record.failure?.kind)) {
        throw new Error('Operation requires explicit resolution');
      }

      changes = {
        status: 'pending',
        attempts: 0,
        failure: null,
        nextAttemptAt: null
      };

      break;
    }

    case 'retry_reconciliation': {
      requireStatus(record, 'confirmed');

      if (
        !record.failure ||
        (
          !retryableKinds.has(record.failure.kind) &&
          record.failure.kind !== 'auth'
        )
      ) {
        throw new Error('Reconciliation requires explicit resolution');
      }

      changes = {
        reconciliationAttempts: 0,
        failure: null,
        nextAttemptAt: null
      };

      break;
    }

    default:
      throw new TypeError('Unsupported outbox event');
  }

  return {
    ...record,
    ...changes,
    revision: safeInteger(
      record.revision + 1,
      'revision'
    ),
    updatedAt: Math.max(record.updatedAt, now)
  };
}
