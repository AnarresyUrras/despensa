import { expect, test } from 'vitest';
import { createInventoryWorkflow, confirmInventoryWorkflow } from '../../src/services/inventoryWorkflows.js';
import { createInventoryOutboxDraft, createOutboxScope } from '../../src/services/outbox/operationContract.js';

const householdId = '00000000-0000-4000-8000-000000000001';
const userId = '00000000-0000-4000-8000-000000000002';
const id = '00000000-0000-4000-8000-000000000003';
const target = { stockId: 'beans', name: 'Beans', locationId: 'loc', unit: 'Dosen', packSize: 400, packUnit: 'g', expiry: '' };
const payload = { retailer: 'REWE', date: '2026-12-17', totalCents: 500, items: [
  { destination: 'stock', target, packages: 2, shopping: { id: 'list', name: 'Beans', qty: 2000, unit: 'g', done: false } },
  { destination: 'stock', target: { ...target, stockId: null, name: 'Rice', unit: 'Packungen' }, packages: 1, shopping: null },
  { destination: 'expense' }
] };
const response = () => ({ action: 'register_reviewed_receipt_purchase', replayed: false, used: [], missing: [],
  receiptFingerprint: 'a'.repeat(32),
  records: [
    { id: 'beans', kind: 'stock' }, { id: 'list', kind: 'shopping' }, { id: 'workflow:' + id + ':1', kind: 'log' },
    { id: 'reviewed-stock:' + id + ':2', kind: 'stock' }, { id: 'workflow:' + id + ':2', kind: 'log' },
    { id: 'receipt:' + id, kind: 'purchase' }
  ], lineResults: [{ line: 1, addedPackages: 2, remainingQuantity: 1200 }, { line: 2, addedPackages: 1, remainingQuantity: null }]
});
const create = () => createInventoryWorkflow(householdId, 'register_reviewed_receipt_purchase', payload, id);

test('the outbox preserves reviewed receipt requests with their own fail-closed RPC', async () => {
  const operation = create();
  const draft = createInventoryOutboxDraft(createOutboxScope('https://fictional.example', userId, householdId), operation, 1000);
  expect(draft.payload.rpc).toBe('register_reviewed_receipt_purchase');
  expect(draft.payload.request.p_payload).toEqual(payload);
  await confirmInventoryWorkflow({ rpc: async (name, request) => {
    expect(name).toBe('register_reviewed_receipt_purchase');
    expect(request.p_operation_id).toBe(id);
    return { data: response(), error: null };
  } }, operation);
  expect(operation.confirmed).toBe(true);
});

test('rejects omitted shopping changes, extra purchase rows, and wrong line fulfillment', async () => {
  for (const change of [
    r => { r.records = r.records.filter(entry => entry.kind !== 'shopping'); },
    r => { r.records.push({ id: 'unrelated', kind: 'purchase' }); },
    r => { r.lineResults[0].remainingQuantity = 800; },
    r => { r.lineResults[1].addedPackages = 3; }
  ]) {
    const data = response();
    change(data);
    const operation = create();
    await expect(confirmInventoryWorkflow({ rpc: async () => ({ data, error: null }) }, operation)).rejects.toThrow();
    expect(operation.confirmed).toBe(false);
  }
});
