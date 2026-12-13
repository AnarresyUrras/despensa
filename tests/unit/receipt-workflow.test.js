import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createInventoryWorkflow, confirmInventoryWorkflow } from '../../src/services/inventoryWorkflows.js';
import { createInventoryOutboxDraft, createOutboxScope } from '../../src/services/outbox/operationContract.js';

const householdId = '00000000-0000-4000-8000-000000000001';
const userId = '00000000-0000-4000-8000-000000000002';
const operationId = '00000000-0000-4000-8000-000000000003';
const payload = {
  retailer: 'REWE', date: '2026-12-12', totalCents: 298,
  items: [{ description: 'Milch', sourceDescription: 'MILCH', kind: 'product',
    amountCents: 298, destination: 'existing', productId: 'milk', quantity: 2,
    unit: 'Stück', location: 'Kühlschrank' }]
};
const create = () => createInventoryWorkflow(householdId, 'register_receipt_purchase', payload, operationId);
const receipt = () => ({
  action: 'register_receipt_purchase', replayed: false, used: [], missing: [],
  receiptFingerprint: 'a'.repeat(32), records: [
    { id: 'receipt:' + operationId, kind: 'purchase' },
    { id: 'milk', kind: 'catalog' }, { id: 'milk-stock', kind: 'stock' },
    { id: 'receipt:' + operationId + ':1', kind: 'log' }
  ]
});

test('receipt workflow preserves the supplied operation ID and immutable request input', () => {
  const operation = create();
  assert.equal(operation.workflow, 'register_receipt_purchase');
  assert.equal(operation.request.p_operation_id, operationId);
  assert.deepEqual(operation.request.p_payload, payload);
  assert.notEqual(operation.request.p_payload, payload);
  assert.equal(operation.confirmed, false);
});

test('outbox accepts the receipt workflow and preserves its scoped operation ID', () => {
  const scope = createOutboxScope('https://fictional.example', userId, householdId);
  const draft = createInventoryOutboxDraft(scope, create(), 1000);
  assert.equal(draft.type, 'inventory_workflow');
  assert.equal(draft.operationId, operationId);
  assert.equal(draft.householdId, householdId);
  assert.equal(draft.payload.rpc, 'register_receipt_purchase');
  assert.deepEqual(draft.payload.request.p_payload, payload);
  assert.ok(Object.isFrozen(draft.payload.request.p_payload));
});

test('receipt response permits catalog records and confirms only once', async () => {
  const operation = create();
  let calls = 0;
  const client = { rpc: async (name, request) => {
    calls += 1;
    assert.equal(name, 'register_receipt_purchase');
    assert.equal(request.p_operation_id, operationId);
    return { data: receipt(), error: null };
  } };
  await confirmInventoryWorkflow(client, operation);
  await confirmInventoryWorkflow(client, operation);
  assert.equal(calls, 1);
  assert.equal(operation.confirmed, true);
  assert.deepEqual(operation.receipt, receipt());
});

test('receipt workflow rejects missing or unrelated purchase confirmation', async () => {
  for (const records of [[{ id: 'milk', kind: 'catalog' }], [{ id: 'receipt:other', kind: 'purchase' }], [...receipt().records, { id: 'unrelated', kind: 'purchase' }]]) {
    const operation = create();
    await assert.rejects(confirmInventoryWorkflow({ rpc: async () => ({ data: { ...receipt(), records }, error: null }) }, operation));
    assert.equal(operation.confirmed, false);
  }
});

test('receipt workflow rejects malformed fingerprints and unexpected record types', async () => {
  for (const data of [{ ...receipt(), receiptFingerprint: 'invalid' }, { ...receipt(), records: [...receipt().records, { id: 'other', kind: 'meal' }] }]) {
    const operation = create();
    await assert.rejects(confirmInventoryWorkflow({ rpc: async () => ({ data, error: null }) }, operation));
    assert.equal(operation.confirmed, false);
  }
});

test('an RPC error leaves the original operation available for a replay', async () => {
  const operation = create();
  await assert.rejects(confirmInventoryWorkflow({ rpc: async () => ({ error: new Error('Network failed') }) }, operation));
  assert.equal(operation.confirmed, false);
  await confirmInventoryWorkflow({ rpc: async (_name, request) => {
    assert.equal(request.p_operation_id, operationId);
    return { data: { ...receipt(), replayed: true }, error: null };
  } }, operation);
  assert.equal(operation.confirmed, true);
  assert.equal(operation.receipt.replayed, true);
});
