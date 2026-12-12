import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createOutboxWorker } from '../../src/services/outbox/outboxWorker.js';
import { createOutboxScope, createInventoryOutboxDraft, outboxScopeKey } from '../../src/services/outbox/operationContract.js';
import { transitionOperation } from '../../src/services/outbox/operationLifecycle.js';
import { unfinishedOperations } from '../../src/services/outbox/outboxReview.js';
const scope = createOutboxScope('https://fictional.example', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002');
const id = '00000000-0000-4000-8000-000000000003';
const now = 1797000000000;
function fixture({ reason = 'receipt_not_found', committed = false, authorized = true, available = true, refresh = true, deactivate = false, head = true } = {}) {
  const draft = createInventoryOutboxDraft(scope, { confirmed: false, request: { p_household_id: scope.householdId, p_operation_id: id, p_item_id: 'old', p_quantity: 'closed', p_delta: -1 } }, now);
  let record = { ...draft, scopeKey: outboxScopeKey(scope), status: 'domain_review', sequence: 2, revision: 3, attempts: 1, reconciliationAttempts: 0, updatedAt: now, nextAttemptAt: null, failure: { kind: 'domain_review', code: 'DOMAIN_REVIEW_REQUIRED' }, receipt: null };
  const original = structuredClone(record);
  const decision = { householdId: scope.householdId, domainVersion: 2, operationId: id, status: committed ? 'committed' : 'review_required', ...(committed ? {} : { reason }) };
  let active = true; let locked = false; const calls = [];
  const worker = createOutboxWorker({ repository: { list: async () => head ? [record] : [{ ...record, operationId: scope.userId, sequence: 1 }, record], async transition(_scope, operationId, rev, event) { assert.equal(locked, true); assert.equal(operationId, id); assert.equal(rev, record.revision); calls.push(event.type); record = transitionOperation(record, event); return record; } }, context: { scope, client: { rpc() { throw new Error('Mutation forbidden'); } }, domainV2Ready: true, isCurrent: () => active, verifyAuthorization: async () => authorized, reconcileLegacy: async () => { calls.push('ledger'); return decision; }, reconcileConfirmed: async () => { calls.push('refresh'); if (deactivate) active = false; return refresh; } }, locks: { async request(_name, _opts, cb) { locked = available; try { return await cb(available ? {} : null); } finally { locked = false; } } }, clock: () => now, random: () => 1 });
  return { worker, original, record: () => record, decision, calls, reviewed: { operationId: id, revision: 3 } };
}
test('explicit archive rechecks receipt and refreshes before closing only the reviewed head', async () => {
  const f = fixture();
  assert.equal((await f.worker.resolveDomainReview(f.reviewed, 'archive')).outcome, 'completed');
  assert.deepEqual(f.calls, ['ledger', 'refresh', 'domain_archive']);
  assert.deepEqual(f.record().payload, f.original.payload);
  assert.equal(f.record().receipt, null);
  assert.equal(f.record().domainResolution.status, 'archived');
  assert.deepEqual(unfinishedOperations([f.record()]), []);
});
test('a newly discovered receipt is confirmed, never archived', async () => {
  const f = fixture({ committed: true });
  assert.equal((await f.worker.resolveDomainReview(f.reviewed, 'archive')).outcome, 'domain_confirmed');
  assert.deepEqual(f.calls, ['ledger', 'domain_reconcile']);
  assert.equal(f.record().domainConfirmation.status, 'committed');
});
test('recheck alone does not close an uncommitted operation', async () => {
  const f = fixture();
  assert.equal((await f.worker.resolveDomainReview(f.reviewed, 'recheck')).outcome, 'domain_review');
  assert.deepEqual(f.record(), f.original);
});
test('unverified ledger contract cannot be archived', async () => {
  const f = fixture({ reason: 'unverified_ledger_contract' });
  await assert.rejects(() => f.worker.resolveDomainReview(f.reviewed, 'archive'));
  assert.deepEqual(f.record(), f.original);
});
test('stale review, wrong head, and lock contention cannot archive', async () => {
  const stale = fixture();
  await assert.rejects(() => stale.worker.resolveDomainReview({ ...stale.reviewed, revision: 2 }, 'archive'));
  const tail = fixture({ head: false });
  await assert.rejects(() => tail.worker.resolveDomainReview(tail.reviewed, 'archive'));
  const locked = fixture({ available: false });
  assert.equal((await locked.worker.resolveDomainReview(locked.reviewed, 'archive')).outcome, 'worker_busy');
  for (const f of [stale, tail, locked]) assert.deepEqual(f.calls, []);
});
test('authorization, failed refresh and changed session prevent archival', async () => {
  const unauthorized = fixture({ authorized: false });
  assert.equal((await unauthorized.worker.resolveDomainReview(unauthorized.reviewed, 'archive')).outcome, 'authorization_required');
  const failed = fixture({ refresh: false });
  await assert.rejects(() => failed.worker.resolveDomainReview(failed.reviewed, 'archive'));
  const inactive = fixture({ deactivate: true });
  assert.equal((await inactive.worker.resolveDomainReview(inactive.reviewed, 'archive')).outcome, 'inactive');
  for (const f of [unauthorized, failed, inactive]) assert.deepEqual(f.record(), f.original);
});
test('lifecycle rejects mismatched proof or a record with an existing receipt', () => {
  const f = fixture();
  assert.throws(() => transitionOperation(f.original, { type: 'domain_archive', decision: { ...f.decision, operationId: scope.userId }, now }));
  assert.throws(() => transitionOperation({ ...f.original, receipt: { action: 'adjust_inventory_quantity' } }, { type: 'domain_archive', decision: f.decision, now }));
});
