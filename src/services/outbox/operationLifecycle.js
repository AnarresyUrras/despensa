import {
  cloneOperationPayload
} from './operationContract.js';
import { manualStockFailureCode } from './manualStockConflict.js';
import { recipeConflictCode, recipeMutation } from './recipeConflict.js';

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
  'PGRST303',
  'MEMBERSHIP_SCOPE_UNCONFIRMED'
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

  // A compatibility gate can reject a replay after an earlier response was
  // lost. It is not proof that the original operation failed. Preserve the
  // immutable request and keep it out of the discardable conflict path.
  if (code === 'PT423') return { kind: 'unknown', code: 'STORAGE_WRITES_PAUSED' };
  if (code === 'PT426') return { kind: 'unknown', code: 'STORAGE_SCHEMA_UNSUPPORTED' };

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

// Purchases may be retried explicitly with their original immutable request.
// A previous uncertain attempt is never proof that the purchase rolled back.
const reviewedPurchaseActions = new Set([
  'register_receipt_purchase', 'register_reviewed_receipt_purchase', 'confirm_reviewed_shopping_purchase'
]);

export function isRejectedPurchaseOperation(record) {
  return reviewedPurchaseActions.has(record?.payload?.rpc) &&
    record.status === 'failed' && record.failure?.kind === 'permanent' && !record.receipt;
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

      let failure = classifyOutboxError(event.error);
      if (failure.kind === 'conflict') {
        const code = manualStockFailureCode(record, event.error) ?? recipeConflictCode(record,event.error);
        if (code) failure = { kind: 'conflict', code };
      }
      // Revision 1 is the first dispatch, not a reset retry counter.
      // Only a structured, definite rejection permits discarding the purchase.
      if (reviewedPurchaseActions.has(record.payload?.rpc)) {
        const firstDispatch = record.revision === 1 && record.attempts === 1;
        if (failure.kind === 'conflict' && (!firstDispatch || !['PT409', '23505'].includes(event.error?.code))) {
          // A generic gateway conflict or a later rejection cannot establish
          // that the previous purchase transaction did not commit.
          failure = { kind: 'unknown', code: 'UNCONFIRMED_OUTCOME' };
        }
        if (firstDispatch && ((failure.kind === 'permanent' && permanentCodes.has(event.error?.code)) ||
              event.error?.code === '22008')) {
          failure = { kind: 'permanent', code: record.payload.rpc === 'confirm_reviewed_shopping_purchase' ? 'PURCHASE_REJECTED' : 'RECEIPT_REJECTED' };
        }
      }
      // A recipe request rejected after an uncertain earlier submission is
      // not proof that its earlier submission failed. Same for gateway-only
      // HTTP 409. Preserve the immutable operation for manual review; do not retry or discard.
      if (recipeMutation(record) && failure.kind === 'conflict' &&
          (record.revision !== 1 || record.attempts !== 1 || !['PT409','23505'].includes(event.error?.code))) {
        failure = {kind:'conflict',code:'RECIPE_UNCERTAIN_CONFLICT'};
      }
      changes = submissionFailure(record, event, now, failure);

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

      if (!retryableKinds.has(record.failure?.kind) && !isRejectedPurchaseOperation(record)) {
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
