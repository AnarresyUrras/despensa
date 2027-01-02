import {
  createOutboxScope,
  outboxScopeKey,
  createInventoryOutboxDraft
} from './operationContract.js';

import {
  captureMutationBase
} from './mutationPreparation.js';

// Admission owns the boundary between a user intention
// and a durably accepted operation.
//
// It must not dispatch RPCs, change confirmed state or
// execute UI callbacks.
export function createOperationAdmission({
  repository,
  scope,
  isCurrent,
  getConfirmedRows,
  getConfirmedView,
  clock = Date.now
}) {
  if (
    typeof repository?.enqueue !== 'function' ||
    typeof isCurrent !== 'function' ||
    typeof getConfirmedRows !== 'function' ||
    typeof getConfirmedView !== 'function'
  ) {
    throw new TypeError('Invalid operation admission context');
  }

  const owner = createOutboxScope(
    scope.projectScope,
    scope.userId,
    scope.householdId,
    scope.membershipId
  );

  const scopeKey = outboxScopeKey(owner);

  function assertCurrent() {
    if (!isCurrent()) {
      throw new Error('Outbox scope is no longer active');
    }
  }

  function prepareMutation(mutator, operationId) {
    assertCurrent();

    if (typeof mutator !== 'function') {
      throw new TypeError('Invalid household mutator');
    }

    // The caller must allocate the ID once and retain the
    // prepared draft if durable acceptance needs a retry.
    if (
      typeof operationId !== 'string' ||
      !operationId.trim()
    ) {
      throw new TypeError('Operation identifier required');
    }

    const rows = getConfirmedRows();

    if (rows === null || rows === undefined) {
      throw new Error('Authoritative household snapshot required');
    }

    const view = getConfirmedView();

    const base = captureMutationBase(rows, view);
    const next = structuredClone(view);

    // Materialize the intention once. Never persist or replay
    // a closure that could produce different IDs or values.
    const result = mutator(next);

    if (result && typeof result.then === 'function') {
      throw new TypeError('Household mutator must be synchronous');
    }

    assertCurrent();

    return base.prepareDraft(
      owner,
      next,
      operationId,
      clock()
    );
  }

  function prepareInventory(operation) {
    assertCurrent();

    return createInventoryOutboxDraft(
      owner,
      operation,
      clock()
    );
  }

  async function accept(draft) {
    assertCurrent();

    if (draft === null) {
      return {
        outcome: 'unchanged',
        active: true,
        record: null
      };
    }

    if (outboxScopeKey(draft) !== scopeKey) {
      throw new Error('Outbox admission scope mismatch');
    }

    // The repository resolves only after the IndexedDB
    // transaction commits successfully.
    const record = await repository.enqueue(draft);

    // A session change during persistence does not erase
    // the accepted operation. It remains owned by the
    // original scope, but must not affect the new UI.
    return {
      outcome: 'accepted',
      active: isCurrent(),
      record
    };
  }

  return Object.freeze({
    prepareMutation,
    prepareInventory,
    accept
  });
}
