import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createOutboxRuntime } from '../../src/services/outbox/outboxRuntime.js';
import { createOutboxScope, outboxScopeKey, createInventoryOutboxDraft } from '../../src/services/outbox/operationContract.js';
import { transitionOperation } from '../../src/services/outbox/operationLifecycle.js';
import { createBatchCookingWorkflow } from '../../src/services/batchCookingWorkflow.js';

const scope = createOutboxScope('https://fictional.example', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002');
const id = '00000000-0000-4000-8000-000000000003';
const now = 1797000000000;
const input = { domainVersion: 2, recipeId: 'recipe-1', cookId: null, medium: 3, small: 2, preparedOn: '2026-12-11', frozenOn: '2026-12-11', location: null, box: '' };
const op = createBatchCookingWorkflow(scope.householdId, input, id);
const legacy = { confirmed: false, request: { p_household_id: scope.householdId, p_operation_id: id, p_item_id: 'old', p_quantity: 'closed', p_delta: -1 } };
const receipt = { action: 'complete_batch_cooking', domainVersion: 2, replayed: false, records: [{ id: 'cooked-batch:' + id, kind: 'cooked_batch' }, { id: 'batch-cooking:' + id + ':1', kind: 'log' }], used: [], missing: [] };
const rows = [{ id: 'recipe-1', kind: 'recipe', seq: 1, data: { id: 'recipe-1', name: 'Soup', ingredients: [] } }];

function fixture({ operation = op, enabled = true, version = 2, status = 'committed', onRead, onCommit, allow = true } = {}) {
  const draft = createInventoryOutboxDraft(scope, operation, now);
  let record = { ...draft, scopeKey: outboxScopeKey(scope), status: 'pending', sequence: 1, revision: 0, attempts: 0, reconciliationAttempts: 0, updatedAt: now, nextAttemptAt: null, failure: null, receipt: null };
  let active = true;
  let revision = 1;
  let member = allow;
  let locked = false;
  const calls = [];
  const snapshots = [];
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: member ? { household_id: scope.householdId, user_id: scope.userId } : null }) };
  const client = { from: () => query, async rpc(name) {
    assert.equal(locked, true);
    calls.push(name);
    if (name === 'get_household_domain_state') return { data: { householdId: scope.householdId, domainVersion: version } };
    if (name === 'get_household_operation_status') return { data: { householdId: scope.householdId, domainVersion: version, operationId: id, status: typeof status === 'function' ? status() : status } };
    if (name === op.workflow) return { data: receipt };
    throw new Error('Unexpected mutation');
  } };
  const repository = { enqueue: async () => record, list: async () => [record], async transition(_scope, _id, rev, event) {
    assert.equal(locked, true); assert.equal(rev, record.revision);
    record = transitionOperation(record, event); return record;
  } };
  const runtime = createOutboxRuntime({ repository, scope, publicKey: 'key', authClient: { auth: {
    getSession: async () => ({ data: { session: { user: { id: scope.userId }, access_token: 'token' } } }),
    getUser: async () => ({ data: { user: { id: scope.userId } } }) } }, isCurrent: () => active,
    getConfirmedRows: () => null, getConfirmedView: () => null, getRealtimeRevision: () => revision,
    commitConfirmedRows: () => { throw new Error('Legacy commit forbidden'); },
    persistSnapshot: () => { throw new Error('Legacy cache forbidden'); },
    ...(enabled ? { commitVersionedSnapshot: snapshot => { snapshots.push(snapshot); return onCommit ? onCommit() : true; } } : {}),
    loadVersionedRows: async (_client, owner, options) => {
      assert.equal(locked, true); assert.deepEqual(owner, scope); assert.equal(options.domainVersion, 2);
      onRead?.({ deactivate: () => { active = false; }, change: () => { revision++; }, revoke: () => { member = false; } });
      return structuredClone(rows);
    }, clientFactory: () => client, locks: { async request(_name, _opts, callback) { locked = true; try { return await callback({}); } finally { locked = false; } } }, clock: () => now, random: () => 1 });
  return { runtime, record: () => record, calls, snapshots };
}

test('v2 runtime submits once and reconciles only into the versioned snapshot', async () => {
  const f = fixture();
  assert.equal((await f.runtime.processNext()).outcome, 'confirmed');
  assert.equal((await f.runtime.processNext()).outcome, 'completed');
  assert.equal(f.calls.filter(name => name === op.workflow).length, 1);
  assert.deepEqual(f.snapshots, [{ domainVersion: 2, rows }]);
  assert.deepEqual(f.record().receipt, receipt);
});
test('without a versioned snapshot consumer v2 remains blocked', async () => {
  const f = fixture({ enabled: false });
  assert.equal((await f.runtime.processNext()).outcome, 'domain_v2_unavailable');
  assert.equal(f.calls.length, 0);
});
test('a rejected snapshot preserves a confirmed operation without replay', async () => {
  const f = fixture({ onCommit: () => false });
  await f.runtime.processNext();
  assert.equal((await f.runtime.processNext()).outcome, 'confirmed');
  assert.equal(f.record().status, 'confirmed');
  assert.equal(f.calls.filter(name => name === op.workflow).length, 1);
});
test('a session change during a read prevents publishing and completing', async () => {
  const f = fixture({ onRead: ({ deactivate }) => deactivate() });
  await f.runtime.processNext();
  assert.equal((await f.runtime.processNext()).outcome, 'inactive');
  assert.equal(f.snapshots.length, 0);
  assert.equal(f.record().status, 'confirmed');
});
test('revision changes invalidate scans before publishing', async () => {
  const f = fixture({ onRead: ({ change }) => change() });
  await f.runtime.processNext();
  assert.equal((await f.runtime.processNext()).outcome, 'confirmed');
  assert.equal(f.snapshots.length, 0);
});
test('versioned runtime acknowledges a committed legacy intention without replay', async () => {
  const f = fixture({ operation: legacy });
  assert.equal((await f.runtime.processNext()).outcome, 'domain_confirmed');
  assert.equal((await f.runtime.processNext()).outcome, 'completed');
  assert.equal(f.record().receipt, null);
  assert.equal(f.record().domainConfirmation.status, 'committed');
  assert.equal(f.calls.includes('adjust_inventory_quantity'), false);
  assert.equal(f.snapshots.length, 1);
});
test('an uncommitted legacy intention is still parked for review', async () => {
  const f = fixture({ operation: legacy, status: 'not_found' });
  assert.equal((await f.runtime.processNext()).outcome, 'domain_review');
  assert.equal((await f.runtime.processNext()).outcome, 'domain_review');
  assert.equal(f.snapshots.length, 0);
});
test('versioned runtime refuses to dispatch into a legacy household', async () => {
  const f = fixture({ operation: legacy, version: 1 });
  await assert.rejects(f.runtime.processNext(), /version/i);
  assert.equal(f.record().status, 'pending');
  assert.equal(f.calls.includes('adjust_inventory_quantity'), false);
});
test('membership revoked during snapshot read cannot publish data', async () => {
  const f = fixture({ onRead: ({ revoke }) => revoke() });
  await f.runtime.processNext();
  assert.equal((await f.runtime.processNext()).outcome, 'confirmed');
  assert.equal(f.snapshots.length, 0);
});
test('explicit refresh uses only the versioned consumer', async () => {
  const f = fixture();
  assert.equal((await f.runtime.refreshConfirmed()).outcome, 'refreshed');
  assert.deepEqual(f.snapshots, [{ domainVersion: 2, rows }]);
  assert.equal(f.calls.includes(op.workflow), false);
});

test('a legacy confirmation that can no longer be verified is not completed', async () => {
  let status = 'committed';
  const f = fixture({ operation: legacy, status: () => status });
  await f.runtime.processNext();
  status = 'not_found';
  await assert.rejects(f.runtime.processNext(), /could not be verified/);
  assert.equal(f.record().status, 'domain_confirmed');
  assert.equal(f.snapshots.length, 0);
});
test('domain completion refuses evidence from a different operation', async () => {
  const f = fixture({ operation: legacy });
  await f.runtime.processNext();
  assert.throws(() => transitionOperation(f.record(), { type: 'domain_complete', now,
    decision: { ...f.record().domainConfirmation, operationId: scope.userId } }), /Invalid domain completion evidence/);
});

test('explicit legacy archive uses the pinned runtime and leaves an audit record without dispatch', async () => {
  const f = fixture({ operation: legacy, status: 'not_found' });
  await f.runtime.processNext();
  const reviewed = { operationId: id, revision: f.record().revision };
  assert.equal((await f.runtime.resolveDomainReview(reviewed, 'archive')).outcome, 'completed');
  assert.equal(f.record().domainResolution.status, 'archived');
  assert.equal(f.record().receipt, null);
  assert.equal(f.snapshots.length, 1);
  assert.equal(f.calls.includes('adjust_inventory_quantity'), false);
});
