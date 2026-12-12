import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createCookedBatchWorkflow, validateCookedBatchReceipt } from '../../src/services/cookedBatchWorkflow.js';
import { createInventoryOutboxDraft, createOutboxScope, outboxScopeKey } from '../../src/services/outbox/operationContract.js';
import { submitOutboxOperation } from '../../src/services/outbox/operationExecutor.js';
import { createOutboxWorker } from '../../src/services/outbox/outboxWorker.js';

const scope = createOutboxScope('https://fictional.example', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002');
const opId = '00000000-0000-4000-8000-000000000003';
const payload = { domainVersion: 2, action: 'consume', recipeId: 'soup', batchId: 'early', size: 'M', quantity: 1 };
const make = p => createCookedBatchWorkflow(scope.householdId, p, opId);
const receipt = { action: 'apply_cooked_batch_operation', domainVersion: 2, replayed: false, records: [{ id: 'early', kind: 'cooked_batch' }, { id: 'cooked-operation:' + opId + ':1', kind: 'log' }] };
const record = status => ({ ...createInventoryOutboxDraft(scope, make(payload), 1), status, scopeKey: outboxScopeKey(scope), revision: 0 });
test('admits only strict v2 payloads and freezes the original intention', () => {
  const p = { ...payload }; const op = make(p); p.quantity = 9;
  const saved = createInventoryOutboxDraft(scope, op, 1);
  assert.deepEqual(saved.payload.request.p_payload, payload); assert.equal(Object.isFrozen(saved.payload.request.p_payload), true);
  for (const change of [{ domainVersion: 1 }, { quantity: 0 }, { size: 'X' }, { quantity: 1.5 }, { batchId: '' }, { extra: true }]) assert.throws(() => make({ ...payload, ...change }));
});
test('requires exact manual target, movement identity and unique records', () => {
  assert.equal(validateCookedBatchReceipt(make(payload), receipt).size, 2);
  for (const records of [[receipt.records[0]], [{ id: 'late', kind: 'cooked_batch' }, receipt.records[1]], [...receipt.records, receipt.records[0]], [receipt.records[0], { id: 'log:wrong', kind: 'log' }]]) assert.throws(() => validateCookedBatchReceipt(make(payload), { ...receipt, records }));
});
test('requires parent and child in partial transfer receipts', () => {
  const op = make({ domainVersion: 2, action: 'move', recipeId: 'soup', batchId: 'early', medium: 1, small: 0, location: 'B', box: '', expected: { id: 'early', recipeId: 'soup', medium: 2, small: 0, location: 'A' } });
  assert.throws(() => validateCookedBatchReceipt(op, receipt));
  assert.equal(validateCookedBatchReceipt(op, { ...receipt, records: [...receipt.records, { id: 'cooked-batch:' + opId, kind: 'cooked_batch' }] }).size, 3);
});
test('executor fails closed until v2 readiness and preserves the RPC request', async () => {
  const saved = record('processing'); const calls = [];
  const context = { scope, isCurrent: () => true, client: { async rpc(name, args) { calls.push([name, args]); return { data: receipt }; } } };
  await assert.rejects(submitOutboxOperation(context, saved), /version 2/); assert.deepEqual(calls, []);
  assert.deepEqual(await submitOutboxOperation({ ...context, domainV2Ready: true }, saved), receipt);
  assert.deepEqual(calls, [['apply_cooked_batch_operation', saved.payload.request]]);
});
test('worker cannot dispatch a v2 operation to a legacy household or unready runtime', async () => {
  for (const ready of [false, true]) {
    const calls = [];
    const worker = createOutboxWorker({ repository: { list: async () => [record('pending')], transition: async () => { throw new Error('Unexpected transition'); } },
      locks: { request: async (_name, _opts, fn) => fn({}) }, context: { scope, isCurrent: () => true, domainV2Ready: ready, verifyAuthorization: async () => true, reconcileConfirmed: async () => true,
        client: { async rpc(name) { calls.push(name); return { data: { householdId: scope.householdId, domainVersion: 1 } }; } } } });
    assert.equal((await worker.processNext()).outcome, 'domain_v2_unavailable');
    assert.deepEqual(calls, ready ? ['get_household_domain_state'] : []);
  }
});
