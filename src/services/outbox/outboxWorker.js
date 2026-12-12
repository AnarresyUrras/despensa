import { MASTER_DATA_RPC } from '../masterDataWorkflow.js';
import { BATCH_PURCHASE_RPC } from '../batchPurchaseWorkflow.js';
import { BATCH_PLAN_RPC } from '../batchPlanWorkflow.js';
import { COOKED_BATCH_RPC } from '../cookedBatchWorkflow.js';
import { STOCK_BATCH_RPC } from '../stockBatchWorkflow.js';
import { BATCH_COOKING_RPC } from '../batchCookingWorkflow.js';
import { readHouseholdDomainState } from './domainReconciliation.js';

import {
  createOutboxScope,
  outboxScopeKey
} from './operationContract.js';

import {
  isDispatchable,
  isReconciliationDue
} from './operationLifecycle.js';

import {
  submitOutboxOperation
} from './operationExecutor.js';

const LOCK_PREFIX = 'vorratsmanager:outbox:';

export function outboxWorkerLockName(scope) {
  return LOCK_PREFIX + outboxScopeKey(scope);
}

export function createOutboxWorker({
  repository,
  context,
  locks = globalThis.navigator?.locks,
  clock = Date.now,
  random = Math.random
}) {
  if (
    !repository ||
    typeof repository.list !== 'function' ||
    typeof repository.transition !== 'function'
  ) {
    throw new TypeError('Invalid outbox repository');
  }

  if (
    typeof context?.isCurrent !== 'function' ||
    typeof context?.verifyAuthorization !== 'function' ||
    typeof context?.reconcileConfirmed !== 'function' ||
    !context.client
  ) {
    throw new TypeError('Incomplete outbox worker context');
  }

  const scope = createOutboxScope(
    context.scope.projectScope,
    context.scope.userId,
    context.scope.householdId
  );

  const lockName = outboxWorkerLockName(scope);

  const executionContext = {
    ...context,
    scope
  };

  function inactive() {
    return { outcome: 'inactive' };
  }

  async function transition(record, type, fields = {}) {
    return repository.transition(
      scope,
      record.operationId,
      record.revision,
      {
        ...fields,
        type,
        now: clock(),
        jitter: random()
      }
    );
  }

  function result(record) {
    return {
      outcome: record.status,
      operationId: record.operationId,
      nextAttemptAt: record.nextAttemptAt
    };
  }

  async function submit(record) {
    // This transaction must commit before any RPC is sent.
    const processing = await transition(record, 'start');

    if (!executionContext.isCurrent()) {
      // Preserve processing for recovery under the original scope.
      return inactive();
    }

    let receipt;

    try {
      receipt = await submitOutboxOperation(
        executionContext,
        processing
      );
    } catch (error) {
      // Store only the lifecycle's sanitized failure category.
      // Keep local persistence errors outside this catch block.
      const rejected = await transition(
        processing,
        'reject',
        { error }
      );

      return result(rejected);
    }

    // Persist late confirmations in the original scope even
    // if the active account changed while the RPC was in flight.
    // A failed persistence transaction must remain recoverable.
    const confirmed = await transition(
      processing,
      'confirm',
      { receipt }
    );

    return result(confirmed);
  }

  async function reconcile(record) {
    try {
      // The integration layer must perform an authoritative read,
      // handle Realtime races, verify continued authorization and
      // commit only to the matching active session.
      const applied = await executionContext.reconcileConfirmed(
        record
      );

      if (!executionContext.isCurrent()) {
        return inactive();
      }

      if (applied !== true) {
        throw new Error('Reconciliation was not acknowledged');
      }
    } catch (error) {
      if (!executionContext.isCurrent()) {
        return inactive();
      }

      const failed = await transition(
        record,
        'reconcile_failed',
        { error }
      );

      return result(failed);
    }

    // If completion persistence fails, the operation stays
    // confirmed and only reconciliation will be repeated.
    const completed = await transition(
      record,
      'complete'
    );

    return result(completed);
  }

  async function processLocked() {
    if (!executionContext.isCurrent()) {
      return inactive();
    }

    const records = await repository.list(scope);

    if (!executionContext.isCurrent()) {
      return inactive();
    }

    // The repository returns records in durable sequence order.
    // Never skip an incomplete operation in the active scope.
    const record = records.find(
      item => item.status !== 'completed'
    );

    if (!record) {
      return { outcome: 'idle' };
    }

    // Parked intentions are never replayed or discarded by the legacy worker.
    if (record.status === 'domain_review') return result(record);
    if (record.status === 'domain_confirmed') {
      if (executionContext.domainV2Ready !== true || !executionContext.reconcileLegacy) return result(record);
      if (!(await executionContext.verifyAuthorization(scope))) {
        return executionContext.isCurrent() ? { outcome: 'authorization_required', operationId: record.operationId } : inactive();
      }
      if (!executionContext.isCurrent()) return inactive();
      // Recheck the immutable request against the server ledger before completion.
      let decision;
      try {
        decision = await executionContext.reconcileLegacy(record);
        if (!executionContext.isCurrent()) return inactive();
        if (decision.status !== 'committed') throw new Error('Legacy confirmation could not be verified');
        const applied = await executionContext.reconcileConfirmed(record);
        if (!executionContext.isCurrent()) return inactive();
        if (applied !== true) throw new Error('Versioned reconciliation was not acknowledged');
      } catch (error) {
        if (!executionContext.isCurrent()) return inactive();
        throw error;
      }
      return result(await transition(record, 'domain_complete', { decision }));
    }

    const v2Operation = [BATCH_COOKING_RPC, STOCK_BATCH_RPC, COOKED_BATCH_RPC, BATCH_PLAN_RPC, BATCH_PURCHASE_RPC, MASTER_DATA_RPC].includes(record.payload.rpc);
    if (v2Operation && executionContext.domainV2Ready !== true) {
      return { outcome: 'domain_v2_unavailable', operationId: record.operationId };
    }

    const now = clock();

    const actionable =
      record.status === 'processing' ||
      isDispatchable(record, now) ||
      isReconciliationDue(record, now);

    if (!actionable && !executionContext.reconcileLegacy) {
      return result(record);
    }

    // This must verify actual membership and session identity.
    // Cached membership alone must not authorize dispatch.
    const authorized =
      await executionContext.verifyAuthorization(scope);

    if (!executionContext.isCurrent()) {
      return inactive();
    }

    if (authorized !== true) {
      return {
        outcome: 'authorization_required',
        operationId: record.operationId
      };
    }

    if (v2Operation) {
      let domain;
      try {
        domain = await readHouseholdDomainState(executionContext.client, scope, executionContext.isCurrent);
      } catch (error) {
        if (!executionContext.isCurrent()) return inactive();
        throw error;
      }
      if (!executionContext.isCurrent()) return inactive();
      if (domain.domainVersion !== 2) return { outcome: 'domain_v2_unavailable', operationId: record.operationId };
    } else if (executionContext.reconcileLegacy) {
      let decision;
      try {
        decision = await executionContext.reconcileLegacy(record);
      } catch (error) {
        if (!executionContext.isCurrent()) return inactive();
        throw error;
      }
      if (!executionContext.isCurrent()) return inactive();
      if (decision.status !== 'legacy_domain') {
        return result(await transition(record, 'domain_reconcile', { decision }));
      }
    }

    if (!actionable) return result(record);

    if (record.status === 'processing') {
      // Exclusive ownership establishes that no other compliant
      // worker is currently processing this interrupted operation.
      const recovered = await transition(
        record,
        'recover'
      );

      return result(recovered);
    }

    if (record.status === 'confirmed') {
      return reconcile(record);
    }

    return submit(record);
  }

  async function resolveDomainReview(reviewed, action) {
    if (!['recheck', 'archive'].includes(action)) throw new TypeError('Invalid review action');
    if (!executionContext.isCurrent()) return inactive();
    if (executionContext.domainV2Ready !== true || !executionContext.reconcileLegacy ||
        typeof locks?.request !== 'function') return { outcome: 'coordination_unavailable' };
    return locks.request(lockName, { mode: 'exclusive', ifAvailable: true }, async lock => {
      if (!lock) return { outcome: 'worker_busy' };
      if (!executionContext.isCurrent()) return inactive();
      const records = await repository.list(scope);
      if (!executionContext.isCurrent()) return inactive();
      const head = records.find(record => record.status !== 'completed');
      if (!head || head.status !== 'domain_review' || head.operationId !== reviewed?.operationId ||
          head.revision !== reviewed.revision) throw new Error('Review changed; inspect again');
      const authorized = await executionContext.verifyAuthorization(scope);
      if (!executionContext.isCurrent()) return inactive();
      if (!authorized) return { outcome: 'authorization_required', operationId: head.operationId };
      const decision = await executionContext.reconcileLegacy(head);
      if (!executionContext.isCurrent()) return inactive();
      if (decision.status === 'committed') return result(await transition(head, 'domain_reconcile', { decision }));
      if (decision.domainVersion !== 2 || decision.status !== 'review_required' ||
          decision.operationId !== head.operationId || decision.householdId !== scope.householdId) {
        throw new Error('Invalid review evidence');
      }
      if (action === 'recheck') return result(head);
      if (decision.reason !== 'receipt_not_found') throw new Error('Cannot archive an unverified operation');
      const refreshed = await executionContext.reconcileConfirmed(head);
      if (!executionContext.isCurrent()) return inactive();
      if (refreshed !== true) throw new Error('Versioned reconciliation was not acknowledged');
      return result(await transition(head, 'domain_archive', { decision }));
    });
  }

  async function processNext() {
    if (!executionContext.isCurrent()) {
      return inactive();
    }

    if (!locks || typeof locks.request !== 'function') {
      // Fail closed on browsers without safe coordination.
      return { outcome: 'coordination_unavailable' };
    }

    return locks.request(
      lockName,
      {
        mode: 'exclusive',
        ifAvailable: true
      },
      async lock => {
        if (!lock) {
          return { outcome: 'worker_busy' };
        }

        // Hold ownership across all asynchronous work,
        // including the final persistence transaction.
        return processLocked();
      }
    );
  }

  return Object.freeze({
    processNext,
    resolveDomainReview
  });
}
