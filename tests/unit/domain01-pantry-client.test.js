import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createStockBatchWorkflow, validateStockBatchReceipt } from '../../src/services/stockBatchWorkflow.js';
import { createInventoryOutboxDraft, createOutboxScope, outboxScopeKey } from '../../src/services/outbox/operationContract.js';
import { submitOutboxOperation } from '../../src/services/outbox/operationExecutor.js';
import { createOutboxWorker } from '../../src/services/outbox/outboxWorker.js';
import { transitionOperation } from '../../src/services/outbox/operationLifecycle.js';

const scope = createOutboxScope('https://fictional.example', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002');
const opId = '00000000-0000-4000-8000-000000000003';
const now = 1797000000000;
const payload = { domainVersion: 2, action: 'receive', productId: 'rice', closed: 2, opened: 0, unit: 'Packungen', expiry: '2027-01-01', location: 'A', notes: '' };
const make = p => createStockBatchWorkflow(scope.householdId, p, opId);
const receipt = () => ({ action: 'apply_stock_batch_operation', domainVersion: 2, replayed: false, records: [
  { id: 'stock-batch:' + opId, kind: 'stock_batch' }, { id: 'stock-operation:' + opId + ':1', kind: 'log' }
] });
function record(status = 'pending') {
  return { ...createInventoryOutboxDraft(scope, make(payload), now), scopeKey: outboxScopeKey(scope),
    status, sequence: 1, revision: 0, attempts: status === 'processing' ? 1 : 0,
    reconciliationAttempts: 0, updatedAt: now, nextAttemptAt: null, failure: null, receipt: null };
}

test('admits a versioned immutable stock intention using its stable operation ID', () => {
  const input = structuredClone(payload);
  const op = make(input);
  input.closed = 99;
  const draft = createInventoryOutboxDraft(scope, op, now);
  assert.equal(draft.operationId, opId);
  assert.deepEqual(draft.payload.request.p_payload, payload);
  assert.equal(Object.isFrozen(draft.payload.request.p_payload), true);
});
test('rejects invalid action fields, unit, date and quantities at admission', () => {
  for (const change of [{ domainVersion: 1 }, { closed: -1 }, { opened: 0.5 }, { unit: 'g' },
    { expiry: '2027-02-29' }, { location: ' ' }, { notes: null }, { extra: true }]) {
    assert.throws(() => make({ ...payload, ...change }));
  }
  assert.throws(() => make({ domainVersion: 2, action: 'open', productId: 'rice', batchId: null, quantity: 1, which: 'opened' }));
});
test('checks the exact affected batch and movement identities in the server receipt', () => {
  assert.equal(validateStockBatchReceipt(make(payload), receipt()).size, 2);
  for (const records of [[receipt().records[0]], [...receipt().records, receipt().records[0]],
    [{ id: 'wrong', kind: 'stock_batch' }, receipt().records[1]],
    [receipt().records[0], { id: 'wrong:1', kind: 'log' }], [...receipt().records, { id: 'legacy', kind: 'stock' }]]) {
    assert.throws(() => validateStockBatchReceipt(make(payload), { ...receipt(), records }));
  }
});
test('requires both parent and child in partial transfer receipts', () => {
  const expected = { id: 'parent', productId: 'rice', closed: 2, opened: 1, location: 'A' };
  const operation = make({ domainVersion: 2, action: 'move', productId: 'rice', batchId: 'parent', closed: 1, opened: 0, location: 'B', expected });
  assert.throws(() => validateStockBatchReceipt(operation, receipt()));
  assert.equal(validateStockBatchReceipt(operation, { ...receipt(), records: [...receipt().records, { id: 'parent', kind: 'stock_batch' }] }).size, 3);
});
test('blocks dispatch before v2 readiness and preserves the immutable request when enabled', async () => {
  const saved = record('processing');
  const calls = [];
  const context = { scope, isCurrent: () => true, client: { async rpc(name, args) { calls.push([name, args]); return { data: receipt() }; } } };
  await assert.rejects(submitOutboxOperation(context, saved), /version 2/i);
  assert.deepEqual(calls, []);
  assert.deepEqual(await submitOutboxOperation({ ...context, domainV2Ready: true }, saved), receipt());
  assert.deepEqual(calls, [['apply_stock_batch_operation', saved.payload.request]]);
});
test('worker does not submit pantry operations to legacy households or unready runtimes', async () => {
  for (const ready of [false, true]) {
    let saved = record();
    const calls = [];
    const worker = createOutboxWorker({ clock: () => now, random: () => 1,
      locks: { request: async (_name, _opts, fn) => fn({}) },
      repository: { list: async () => [saved], async transition(_owner, _id, _rev, event) { saved = transitionOperation(saved, event); return saved; } },
      context: { scope, isCurrent: () => true, domainV2Ready: ready, verifyAuthorization: async () => true,
        reconcileConfirmed: async () => true, reconcileLegacy: async () => { throw new Error('Not legacy'); },
        client: { async rpc(name) { calls.push(name); return { data: { householdId: scope.householdId, domainVersion: 1 } }; } } } });
    assert.equal((await worker.processNext()).outcome, 'domain_v2_unavailable');
    assert.equal(saved.attempts, 0);
    assert.deepEqual(calls, ready ? ['get_household_domain_state'] : []);
  }
});
