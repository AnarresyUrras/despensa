import { isRejectedPurchaseOperation } from './operationLifecycle.js';
import { conflictMessageKey as manualConflictMessageKey } from './manualStockConflict.js';
import { recipeConflictMessageKey, recipeConflictSafeToDiscard } from './recipeConflict.js';

export function conflictMessageKey(record){
  return recipeConflictMessageKey(record)??manualConflictMessageKey(record);
}

export function unfinishedOperations(records) {
  return records
    .filter(record => record.status !== 'completed')
    .sort((a, b) => a.sequence - b.sequence);
}

export function reviewSignature(records) {
  return unfinishedOperations(records).map(record => ({
    operationId: record.operationId,
    revision: record.revision
  }));
}

export function canDiscardRejectedQueue(records) {
  const [head, ...tail] = unfinishedOperations(records);

  return Boolean(
    ((head?.status === 'conflict' && head.failure?.kind === 'conflict' && !head.receipt && recipeConflictSafeToDiscard(head)) ||
      (isRejectedPurchaseOperation(head) && ['RECEIPT_REJECTED', 'PURCHASE_REJECTED'].includes(head.failure.code) &&
        head.revision === 2 && head.attempts === 1)) &&
    tail.every(record =>
      record.status === 'pending' &&
      record.attempts === 0 &&
      record.revision === 0 &&
      !record.receipt
    )
  );
}

export function assertDiscardableQueue(records, reviewed) {
  if (
    !canDiscardRejectedQueue(records) ||
    JSON.stringify(reviewSignature(records)) !==
      JSON.stringify(reviewed)
  ) {
    throw new Error('Queue changed or contains ambiguous work');
  }
}

export function manualRetryEvent(record) {
  if (!record) return null;

  if (record.status === 'auth_required') {
    return 'resume_auth';
  }

  if (
    (['retry_wait', 'failed'].includes(record.status) &&
      ['transient', 'unknown'].includes(record.failure?.kind)) ||
    isRejectedPurchaseOperation(record)
  ) {
    return 'retry';
  }

  if (
    record.status === 'confirmed' &&
    record.failure &&
    record.failure.kind !== 'permanent' &&
    record.failure.kind !== 'conflict'
  ) {
    return 'retry_reconciliation';
  }

  return null;
}

function canonical(value) {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }

  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value).sort().map(
        key => [key, canonical(value[key])]
      )
    );
  }

  return value;
}

export function assertFormUnchanged(
  editing,
  kind,
  id,
  current
) {
  // Existing demo and legacy callers remain unchanged.
  if (!editing) return;

  if (
    editing.kind !== kind ||
    editing.id !== id ||
    !editing.original ||
    !current ||
    JSON.stringify(canonical(editing.original)) !==
      JSON.stringify(canonical(current))
  ) {
    throw new Error(
      'Record changed while the form was open'
    );
  }
}
