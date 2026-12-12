import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createBatchCookingWorkflow, validateBatchCookingReceipt } from '../../src/services/batchCookingWorkflow.js';
import { createInventoryOutboxDraft, createOutboxScope, outboxScopeKey } from '../../src/services/outbox/operationContract.js';
import { submitOutboxOperation } from '../../src/services/outbox/operationExecutor.js';
import { createOutboxWorker } from '../../src/services/outbox/outboxWorker.js';
import { transitionOperation } from '../../src/services/outbox/operationLifecycle.js';
import { nextOutboxWake } from '../../src/services/outbox/retryScheduling.js';

const scope = createOutboxScope('https://fictional.example',
  '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002');
const operationId = '00000000-0000-4000-8000-000000000003';
const now = 1797000000000;
const input = { domainVersion: 2, recipeId: 'recipe-1', cookId: 'cook:1', medium: 3, small: 2,
  preparedOn: '2026-12-11', frozenOn: '2026-12-11', location: null, box: '' };
const operation = (changes = {}) => createBatchCookingWorkflow(scope.householdId, { ...input, ...changes }, operationId);
const receipt = () => ({ action: 'complete_batch_cooking', domainVersion: 2, replayed: false,
  records: [{ id: 'cooked-batch:' + operationId, kind: 'cooked_batch' },
    { id: 'batch-cooking:' + operationId + ':1', kind: 'log' },
    { id: 'cook:1', kind: 'cook' }], used: [], missing: [] });

function record(status = 'pending') {
  const draft = createInventoryOutboxDraft(scope, operation(), now);
  return { ...draft, scopeKey: outboxScopeKey(scope), status, sequence: 1, revision: 0,
    attempts: status === 'processing' ? 1 : 0, reconciliationAttempts: 0, updatedAt: now,
    nextAttemptAt: null, failure: null, receipt: null };
}

test('creates the exact versioned SQL request and retains a stable operation ID', () => {
  const payload = structuredClone(input);
  const op = createBatchCookingWorkflow(scope.householdId, payload, operationId);
  payload.medium = 99;
  assert.deepEqual(op, { workflow: 'complete_batch_cooking', confirmed: false,
    request: { p_household_id: scope.householdId, p_operation_id: operationId, p_payload: input } });
  const draft = createInventoryOutboxDraft(scope, op, now);
  assert.equal(draft.schemaVersion, 1);
  assert.equal(draft.payload.request.p_payload.domainVersion, 2);
  assert.equal(draft.operationId, operationId);
  assert.equal(Object.isFrozen(draft.payload.request.p_payload), true);
});

test('rejects invalid quantities, dates, version, identities and extra payload fields', () => {
  for (const changes of [{ medium: -1 }, { small: 0.5 }, { medium: Number.MAX_SAFE_INTEGER },
    { preparedOn: '2026-02-29' }, { frozenOn: '2026-12-10' }, { preparedOn: null },
    { domainVersion: 1 }, { recipeId: ' recipe-1' }, { cookId: '' }, { location: ' ' },
    { box: null }, { unknown: true }]) {
    assert.throws(() => operation(changes));
  }
  assert.throws(() => createInventoryOutboxDraft(scope, { ...operation(), request: {
    ...operation().request, p_payload: { ...input, medium: -2 } } }, now));
});

test('accepts a versioned receipt and validates expected record identities', () => {
  const valid = receipt();
  valid.records.push({ id: 'stock-1', kind: 'stock_batch' }, { id: 'check:auto:rice', kind: 'shopping' },
    { id: 'batch-cooking:' + operationId + ':2', kind: 'log' });
  valid.missing.push({ productId: null, name: 'Rice', qty: 1 });
  assert.deepEqual([...validateBatchCookingReceipt(operation(), valid)], valid.records.map(r => [r.id, r.kind]));
  assert.doesNotThrow(() => validateBatchCookingReceipt(operation(), { ...valid, replayed: true }));
});

test('rejects malformed, duplicate or wrong-operation receipts', () => {
  for (const bad of [ { ...receipt(), domainVersion: 1 }, { ...receipt(), replayed: 'false' },
    { ...receipt(), records: receipt().records.slice(1) },
    { ...receipt(), records: [...receipt().records, receipt().records[0]] },
    { ...receipt(), records: receipt().records.map(r => r.kind === 'log' ? { ...r, id: 'wrong:1' } : r) },
    { ...receipt(), records: [...receipt().records, { id: 'legacy', kind: 'meal' }] },
    { ...receipt(), records: [...receipt().records, { id: 'stock-1', kind: 'stock_batch' }] },
    { ...receipt(), records: [...receipt().records, { id: 'wrong-cook', kind: 'cook' }] },
    { ...receipt(), missing: [{ name: 'Rice', qty: -1 }] } ]) {
    assert.throws(() => validateBatchCookingReceipt(operation(), bad));
  }
});

test('zero portions require no new batch and an unscheduled cook requires no deleted slot', () => {
  const zero = operation({ medium: 0, small: 0 });
  const zeroReceipt = { ...receipt(), records: [{ id: 'cook:1', kind: 'cook' }] };
  assert.doesNotThrow(() => validateBatchCookingReceipt(zero, zeroReceipt));
  assert.throws(() => validateBatchCookingReceipt(zero, receipt()));
  const recook = operation({ cookId: null });
  assert.doesNotThrow(() => validateBatchCookingReceipt(recook, { ...receipt(), records: receipt().records.slice(0, 2) }));
  assert.throws(() => validateBatchCookingReceipt(recook, receipt()));
});

test('executor cannot dispatch a v2 operation without the explicit v2 readiness gate', async () => {
  let calls = 0;
  await assert.rejects(submitOutboxOperation({ scope, isCurrent: () => true,
    client: { async rpc() { calls++; return { data: receipt() }; } } }, record('processing')), /version 2/i);
  assert.equal(calls, 0);
});

test('enabled executor submits the immutable request and validates the real receipt shape', async () => {
  const saved = record('processing');
  const calls = [];
  const context = { scope, isCurrent: () => true, domainV2Ready: true,
    client: { async rpc(name, args) { calls.push([name, args]); return { data: receipt() }; } } };
  assert.deepEqual(await submitOutboxOperation(context, saved), receipt());
  assert.deepEqual(calls, [['complete_batch_cooking', saved.payload.request]]);
  assert.deepEqual(saved.payload.request.p_payload, input);
  context.client.rpc = async () => ({ data: { ...receipt(), domainVersion: 1 } });
  await assert.rejects(submitOutboxOperation(context, saved));
});

function workerFixture({ ready = false, version = 2, inactiveDuringRead = false } = {}) {
  let saved = record();
  let current = true;
  const calls = [];
  const worker = createOutboxWorker({ clock: () => now, random: () => 1,
    locks: { request: async (_name, _opts, fn) => fn({}) },
    repository: { list: async () => [saved], async transition(_owner, _id, revision, event) {
      assert.equal(revision, saved.revision);
      saved = transitionOperation(saved, event); return saved;
    } },
    context: { scope, isCurrent: () => current, domainV2Ready: ready,
      verifyAuthorization: async () => true, reconcileConfirmed: async () => true,
      reconcileLegacy: async () => { throw new Error('V2 is not a legacy operation'); },
      client: { async rpc(name) {
        calls.push(name);
        if (name === 'get_household_domain_state') {
          if (inactiveDuringRead) current = false;
          return { data: { householdId: scope.householdId, domainVersion: version } };
        }
        if (name === 'complete_batch_cooking') return { data: receipt() };
        throw new Error('Unexpected RPC');
      } } } });
  return { worker, calls, saved: () => saved };
}

test('worker parks v2 work without consuming a retry or scheduling a busy loop when not ready', async () => {
  const f = workerFixture();
  const result = await f.worker.processNext();
  assert.equal(result.outcome, 'domain_v2_unavailable');
  assert.equal(f.saved().attempts, 0);
  assert.deepEqual(f.calls, []);
  assert.equal(nextOutboxWake({ records: [f.saved()], cycle: result }), null);
});

test('enabled worker checks the authoritative version before sending, never uses legacy reconciliation', async () => {
  const f = workerFixture({ ready: true });
  assert.equal((await f.worker.processNext()).outcome, 'confirmed');
  assert.deepEqual(f.calls, ['get_household_domain_state', 'complete_batch_cooking']);
  assert.equal((await f.worker.processNext()).outcome, 'completed');
  assert.deepEqual(f.calls, ['get_household_domain_state', 'complete_batch_cooking', 'get_household_domain_state']);
});

test('enabled worker preserves v2 work for a version-one household or a changed session', async () => {
  const legacy = workerFixture({ ready: true, version: 1 });
  assert.equal((await legacy.worker.processNext()).outcome, 'domain_v2_unavailable');
  assert.equal(legacy.saved().attempts, 0);
  assert.deepEqual(legacy.calls, ['get_household_domain_state']);
  const changed = workerFixture({ ready: true, inactiveDuringRead: true });
  assert.equal((await changed.worker.processNext()).outcome, 'inactive');
  assert.equal(changed.saved().attempts, 0);
  assert.deepEqual(changed.calls, ['get_household_domain_state']);
});
