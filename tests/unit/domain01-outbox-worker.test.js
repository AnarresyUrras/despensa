import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createOutboxScope, createInventoryOutboxDraft, outboxScopeKey } from '../../src/services/outbox/operationContract.js';
import { transitionOperation } from '../../src/services/outbox/operationLifecycle.js';
import { createOutboxWorker } from '../../src/services/outbox/outboxWorker.js';
import { reconcileLegacyOperation } from '../../src/services/outbox/domainReconciliation.js';
import { canDiscardRejectedQueue, manualRetryEvent } from '../../src/services/outbox/outboxReview.js';
import { nextOutboxWake } from '../../src/services/outbox/retryScheduling.js';

const scope = createOutboxScope('https://fictional.example',
  '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002');
const operationId = '00000000-0000-4000-8000-000000000003';
const now = 1797000000000;

function fixture({ version = 2, status = 'not_found', initial = 'pending', switchSession = false, lookupError = false, enabled = true, unknown = false } = {}) {
  const draft = createInventoryOutboxDraft(scope, {
    confirmed: false,
    request: { p_household_id: scope.householdId, p_operation_id: operationId, p_item_id: 'stock-1', p_quantity: 'closed', p_delta: -1 }
  }, now);
  let record = { ...draft, scopeKey: outboxScopeKey(scope), status: initial, revision: 0, sequence: 1,
    attempts: initial === 'pending' ? 0 : 1, reconciliationAttempts: 0, updatedAt: now,
    nextAttemptAt: null, failure: null, receipt: null };
  if (unknown) record.payload = { ...record.payload, rpc: 'unknown_workflow' };
  const calls = [];
  let active = true;
  let locked = false;
  let refreshed = 0;
  const client = { async rpc(name) {
    assert.equal(locked, true);
    calls.push(name);
    if (name === 'get_household_domain_state') {
      if (switchSession) active = false;
      if (lookupError) return { error: new Error('unavailable') };
      return { data: { householdId: scope.householdId, domainVersion: version } };
    }
    if (name === 'get_household_operation_status') return { data: { householdId: scope.householdId, domainVersion: version, operationId, status } };
    if (name === 'adjust_inventory_quantity') return { data: { kind: 'stock', item: { id: 'stock-1' }, movement: { id: 'op:' + operationId }, replayed: false } };
    throw new Error('Unexpected RPC');
  } };
  const context = { scope, client, isCurrent: () => active, verifyAuthorization: async () => true,
    reconcileConfirmed: async () => { refreshed++; return true; },
    ...(enabled ? { reconcileLegacy: entry => reconcileLegacyOperation(client, scope, entry, () => active) } : {}) };
  const repository = { list: async () => [record], async transition(owner, id, revision, event) {
    assert.equal(locked, true);
    assert.deepEqual(owner, scope);
    assert.equal(id, operationId);
    assert.equal(revision, record.revision);
    record = transitionOperation(record, event);
    return record;
  } };
  const worker = createOutboxWorker({ repository, context, clock: () => now, random: () => 1,
    locks: { async request(_name, _options, callback) { locked = true; try { return await callback({}); } finally { locked = false; } } } });
  return { worker, calls, record: () => record, refreshed: () => refreshed };
}

test('a migrated uncommitted intention is retained without submission or consuming a retry', async () => {
  const f = fixture();
  const original = structuredClone(f.record().payload);
  assert.equal((await f.worker.processNext()).outcome, 'domain_review');
  assert.deepEqual(f.calls, ['get_household_domain_state', 'get_household_operation_status']);
  assert.deepEqual(f.record().payload, original);
  assert.equal(f.record().attempts, 0);
  assert.equal(f.record().receipt, null);
  assert.equal(f.record().failure.code, 'DOMAIN_REVIEW_REQUIRED');
  assert.equal(canDiscardRejectedQueue([f.record()]), false);
  assert.equal(manualRetryEvent(f.record()), null);
  assert.equal(nextOutboxWake({ records: [f.record()] }), null);
  assert.equal((await f.worker.processNext()).outcome, 'domain_review');
  assert.equal(f.calls.length, 2);
});

test('committed legacy intention is held with proof, not a fabricated business receipt', async () => {
  const f = fixture({ status: 'committed', initial: 'processing' });
  assert.equal((await f.worker.processNext()).outcome, 'domain_confirmed');
  assert.equal(f.record().domainConfirmation.status, 'committed');
  assert.equal(f.record().receipt, null);
  assert.equal(f.record().attempts, 1);
  assert.equal((await f.worker.processNext()).outcome, 'domain_confirmed');
  assert.equal(f.refreshed(), 0);
  assert.equal(f.calls.length, 2);
  assert.equal(nextOutboxWake({ records: [f.record()] }), null);
});

test('version one preserves the existing submission and reconciliation flow', async () => {
  const f = fixture({ version: 1 });
  assert.equal((await f.worker.processNext()).outcome, 'confirmed');
  assert.deepEqual(f.calls, ['get_household_domain_state', 'adjust_inventory_quantity']);
  assert.equal((await f.worker.processNext()).outcome, 'completed');
  assert.equal(f.refreshed(), 1);
});

test('interrupted v1 work is recovered without replay in the same cycle', async () => {
  const f = fixture({ version: 1, initial: 'processing' });
  assert.equal((await f.worker.processNext()).outcome, 'retry_wait');
  assert.deepEqual(f.calls, ['get_household_domain_state']);
});

test('a disabled rollout leaves the existing v1 worker unchanged', async () => {
  const f = fixture({ enabled: false });
  assert.equal((await f.worker.processNext()).outcome, 'confirmed');
  assert.deepEqual(f.calls, ['adjust_inventory_quantity']);
});

test('server lookup errors leave the original record unchanged', async () => {
  const f = fixture({ lookupError: true });
  const before = structuredClone(f.record());
  await assert.rejects(f.worker.processNext(), /unavailable/);
  assert.deepEqual(f.record(), before);
  assert.deepEqual(f.calls, ['get_household_domain_state']);
});

test('a session switch during the version lookup cannot persist or submit', async () => {
  const f = fixture({ switchSession: true });
  const before = structuredClone(f.record());
  assert.equal((await f.worker.processNext()).outcome, 'inactive');
  assert.deepEqual(f.record(), before);
  assert.deepEqual(f.calls, ['get_household_domain_state']);
});

test('unknown legacy RPCs are retained for review without a guessed receipt', async () => {
  const f = fixture({ unknown: true });
  assert.equal((await f.worker.processNext()).outcome, 'domain_review');
  assert.deepEqual(f.calls, ['get_household_domain_state']);
});

test('legacy conflicts and exhausted failures can be checked against the ledger', async () => {
  for (const initial of ['conflict', 'failed', 'auth_required', 'retry_wait']) {
    const f = fixture({ initial, status: 'committed' });
    assert.equal((await f.worker.processNext()).outcome, 'domain_confirmed');
    assert.equal(f.record().attempts, 1);
    assert.deepEqual(f.calls, ['get_household_domain_state', 'get_household_operation_status']);
  }
});

test('a domain review transition cannot be forged for another operation', () => {
  const f = fixture();
  assert.throws(() => transitionOperation(f.record(), { type: 'domain_reconcile', now,
    decision: { householdId: scope.householdId, operationId: scope.userId, domainVersion: 2, status: 'committed' } }));
});

test('existing confirmation cannot be downgraded when the ledger returns not found', async () => {
  const f = fixture({ initial: 'confirmed' });
  const before = structuredClone(f.record());
  await assert.rejects(f.worker.processNext(), /Cannot downgrade/);
  assert.deepEqual(f.record(), before);
  assert.equal(f.refreshed(), 0);
});

test('a previously confirmed operation is parked before any v2 read or completion', async () => {
  const f = fixture({ initial: 'confirmed', status: 'committed' });
  assert.equal((await f.worker.processNext()).outcome, 'domain_confirmed');
  assert.equal(f.refreshed(), 0);
  assert.equal((await f.worker.processNext()).outcome, 'domain_confirmed');
  assert.deepEqual(f.calls, ['get_household_domain_state', 'get_household_operation_status']);
});
