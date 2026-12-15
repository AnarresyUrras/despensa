import { test } from 'vitest';
import assert from 'node:assert/strict';
import { rpcWithConsumptionReconciliation } from '../../src/services/consumptionReconciliation.js';
import { createInventoryAdjustment, confirmInventoryAdjustment } from '../../src/services/inventoryOperations.js';
import { createInventoryWorkflow, confirmInventoryWorkflow } from '../../src/services/inventoryWorkflows.js';
import { createInventoryOutboxDraft, createOutboxScope, outboxScopeKey } from '../../src/services/outbox/operationContract.js';
import { submitOutboxOperation } from '../../src/services/outbox/operationExecutor.js';

const household = '00000000-0000-4000-8000-000000000001';
const op = '00000000-0000-4000-8000-000000000002';
const guard = { code: '40001', message: 'Pending automatic consumption; reconcile inventory before replenishing' };
const rejected = { error: guard };
const caughtUp = { data: [{ stockId: 'food', status: 'processed', consumed: 4, remainingStock: 0, processedOccurrences: 5 }] };
const request = { p_household_id: household, p_operation_id: op, p_payload: { productId: 'product' } };
function fixture(...responses) {
  const calls = [];
  return { calls, client: { async rpc(name, payload) {
    calls.push([name, structuredClone(payload)]);
    assert.ok(responses.length, 'Unexpected RPC');
    const response = responses.shift();
    if (typeof response === 'function') return response();
    return response;
  } } };
}

test('additive purchase retries the exact operation after settling old stock', async () => {
  const receipt = { action: 'register_purchase', records: [{ id: 'food', kind: 'stock' }], used: [], missing: [], replayed: false };
  const { client, calls } = fixture(rejected, caughtUp, { data: receipt });
  const operation = createInventoryWorkflow(household, 'register_purchase', request.p_payload, op);
  await confirmInventoryWorkflow(client, operation, () => true);
  assert.equal(operation.confirmed, true);
  assert.deepEqual(calls, [
    ['register_purchase', request],
    ['reconcile_inventory_consumption', { p_household_id: household }],
    ['register_purchase', request]
  ]);
});

test('barcode replenishment retries the same delta and UUID, not an absolute count', async () => {
  const operation = createInventoryAdjustment(household, 'food', 'closed', 12);
  const receipt = { kind: 'stock', item: { id: 'food', closed: 12, opened: 0 }, movement: { id: 'op:' + operation.request.p_operation_id }, replayed: false };
  const { client, calls } = fixture(rejected, caughtUp, { data: receipt });
  await confirmInventoryAdjustment(client, operation, () => true);
  assert.equal(operation.confirmed, true);
  assert.deepEqual(calls[0], calls[2]);
  assert.equal(calls[2][1].p_delta, 12);
});

test('an absolute edit or derived purchase is not silently rebased after catch-up', async () => {
  const stale = { code: '22023', message: 'Stock changed; review the shopping requirement' };
  const operation = createInventoryWorkflow(household, 'confirm_shopping_purchase', {
    stockId: 'food', quantity: 12, expected: { closed: 3, opened: 1, min: 5, unit: 'Dosen' }
  }, op);
  const { client, calls } = fixture(rejected, caughtUp, { error: stale });
  await assert.rejects(confirmInventoryWorkflow(client, operation, () => true), error => error === stale);
  assert.equal(operation.confirmed, false);
  assert.deepEqual(calls[0], calls[2]);
});

test('a normal success, unrelated serialization error or ambiguous transport outcome does not trigger catch-up', async () => {
  for (const response of [{ data: { replayed: true } }, { error: { code: '40001', message: 'Serialization conflict' } }, { error: { code: '08006', message: 'Connection lost' } }, { error: { code: '42501', message: guard.message } }]) {
    const { client, calls } = fixture(response);
    assert.equal(await rpcWithConsumptionReconciliation(client, 'register_purchase', request), response);
    assert.equal(calls.length, 1);
  }
});

test('catch-up failure or malformed response never submits the purchase again', async () => {
  const failure = { code: '42501', message: 'Household membership required' };
  for (const response of [{ error: failure }, { data: null }]) {
    const { client, calls } = fixture(rejected, response);
    await assert.rejects(rpcWithConsumptionReconciliation(client, 'register_purchase', request));
    assert.equal(calls.length, 2);
  }
});

test('scope changes prevent both catch-up and retry from running in a different household session', async () => {
  let current = false;
  const first = fixture(rejected);
  assert.equal(await rpcWithConsumptionReconciliation(first.client, 'register_purchase', request, () => current), rejected);
  assert.equal(first.calls.length, 1);
  current = true;
  const second = fixture(rejected, () => { current = false; return caughtUp; });
  assert.equal(await rpcWithConsumptionReconciliation(second.client, 'register_purchase', request, () => current), rejected);
  assert.equal(second.calls.length, 2);
});

test('a second pending-consumption rejection does not loop inside the worker', async () => {
  const { client, calls } = fixture(rejected, caughtUp, rejected);
  assert.equal(await rpcWithConsumptionReconciliation(client, 'register_purchase', request), rejected);
  assert.equal(calls.length, 3);
});

test('product rule edits use the same safe catch-up contract', async () => {
  const ruleGuard = { error: { code: '40001', message: 'Pending automatic consumption; reconcile inventory before editing the product rule' } };
  const { client, calls } = fixture(ruleGuard, caughtUp, { data: { replayed: false } });
  await rpcWithConsumptionReconciliation(client, 'edit_inventory_item', request);
  assert.deepEqual(calls[0], calls[2]);
});


test('durable outbox preserves its original request and receipt across reconciliation', async () => {
  const operation = createInventoryWorkflow(household, 'register_purchase', request.p_payload, op);
  const scope = createOutboxScope('https://fictional.example', '00000000-0000-4000-8000-000000000003', household);
  const draft = createInventoryOutboxDraft(scope, operation, 1797000000000);
  const record = { ...draft, scopeKey: outboxScopeKey(scope), status: 'processing' };
  const before = structuredClone(record);
  const receipt = { action: 'register_purchase', records: [{ id: 'food', kind: 'stock' }], used: [], missing: [], replayed: false };
  const { client, calls } = fixture(rejected, caughtUp, { data: receipt });
  assert.deepEqual(await submitOutboxOperation({ client, scope, isCurrent: () => true }, record), receipt);
  assert.deepEqual(record, before);
  assert.deepEqual(calls[0], calls[2]);
});
