import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createInventoryWorkflow, confirmInventoryWorkflow, readInventoryWorkflow } from '../../src/services/inventoryWorkflows.js';
import { createInventoryOutboxDraft, createOutboxScope } from '../../src/services/outbox/operationContract.js';
import { loadHouseholdPages } from '../../src/services/cloudPagination.js';
import { createWriteCoordinator } from '../../src/features/sync/writeCoordinator.js';

const hid = '00000000-0000-4000-8000-000000000001';
const user = '00000000-0000-4000-8000-000000000002';
const opId = '00000000-0000-4000-8000-000000000003';
const id = 'kitchen-layout:household';
const layout = { id, walls: [] };
const payload = { expected: null, next: layout };
const record = { id, kind: 'kitchen_layout', data: layout };
const receipt = { action: 'save_kitchen_layout', replayed: false, records: [{ id, kind: 'kitchen_layout' }], used: [], missing: [] };
const operation = () => createInventoryWorkflow(hid, 'save_kitchen_layout', payload, opId);

test('kitchen saves retain the exact expected layout and operation ID in the durable outbox', () => {
  const op = operation();
  const scope = createOutboxScope('https://example.invalid', user, hid);
  const draft = createInventoryOutboxDraft(scope, op);
  assert.equal(draft.payload.rpc, 'save_kitchen_layout');
  assert.equal(draft.operationId, opId);
  assert.deepEqual(draft.payload.request.p_payload, payload);
  assert.notEqual(draft.payload.request.p_payload, payload);
});

test('accepts a single kitchen receipt and rejects unrelated records or invalid identities', async () => {
  const op = operation();
  await confirmInventoryWorkflow({ rpc: async () => ({ data: receipt }) }, op);
  assert.equal(op.confirmed, true);
  for (const records of [[{ id: 'foreign-stock', kind: 'stock' }], [{ id: 'other', kind: 'kitchen_layout' }], [...receipt.records, { id: 'other', kind: 'stock' }]]) {
    const invalid = operation();
    await assert.rejects(confirmInventoryWorkflow({ rpc: async () => ({ data: { ...receipt, records } }) }, invalid));
    assert.equal(invalid.confirmed, false);
  }
});

test('loads the new record kind without dropping existing inventory', async () => {
  const rows = [{ ...record, seq: 1 }, { id: 'stock:a', kind: 'stock', data: { id: 'stock:a', closed: 3 }, seq: 2 }];
  let cursor;
  const q = { select: () => q, eq: () => q, gt: (_key, value) => { cursor = value; return q; }, limit: () => q,
    order: async () => ({ data: cursor ? [] : rows, error: null }) };
  assert.deepEqual(await loadHouseholdPages({ from: () => q }, hid), rows);
});

test('reconciles the current layout rather than trusting a historical replay receipt', async () => {
  const op = operation();
  await confirmInventoryWorkflow({ rpc: async () => ({ data: { ...receipt, replayed: true } }) }, op);
  const current = { ...record, data: { id, walls: [{ id: 'wall:new' }] } };
  const q = { select: () => q, eq: (key, value) => { assert.equal(key, 'household_id'); assert.equal(value, hid); return q; },
    in: async (_key, ids) => { assert.deepEqual(ids, [id]); return { data: [current], count: 1 }; } };
  assert.deepEqual(await readInventoryWorkflow({ from: () => q }, op), { rows: [current], missing: [] });
});

function coordinatorFixture(rpc) {
  const ref = current => ({ current });
  const scope = { hid, userId: user };
  const dataRef = ref({ kitchenLayouts: [], stock: [{ id: 'stock:a', closed: 3 }] });
  const pendingAdjustmentRef = ref(null);
  const reads = [];
  const q = { select: () => q, eq: () => q, in: async (_key, ids) => { reads.push(ids); return { data: [record], count: 1 }; } };
  const coordinator = createWriteCoordinator({ supabase: { rpc, from: () => q }, dataRef, queueRef: ref(Promise.resolve()),
    mutationRef: ref(null), retryFormsRef: ref(new Map()), pendingAdjustmentRef, adjustmentReadRef: ref(null),
    fileActionRef: ref(null), processingRef: ref(false), logoutPendingRef: ref(false), setMutationBusy: () => {},
    setAdjustmentPending: () => {}, setMessage: () => {}, captureScope: () => scope, isCurrentScope: current => current === scope,
    commit: next => { dataRef.current = next; return true; }, normalize: next => next,
    syncAutoShopping: () => {}, KINDS: { kitchenLayouts: 'kitchen_layout', stock: 'stock' }, KEY_BY_KIND: { kitchen_layout: 'kitchenLayouts', stock: 'stock' } });
  return { coordinator, dataRef, pendingAdjustmentRef, reads };
}

test('a definitive concurrent save conflict clears pending state without changing the prior snapshot', async () => {
  const f = coordinatorFixture(async () => ({ error: { code: 'PT409', message: 'Kitchen layout changed' } }));
  const before = structuredClone(f.dataRef.current);
  let acknowledged = false;
  assert.equal(await f.coordinator.runInventoryWorkflow('save_kitchen_layout', payload, () => { acknowledged = true; }, [], opId), false);
  assert.deepEqual(f.dataRef.current, before);
  assert.equal(f.pendingAdjustmentRef.current, null);
  assert.equal(acknowledged, false);
  assert.deepEqual(f.reads, []);
});

test('an ambiguous save retries the same UUID and reconciles only the kitchen record', async () => {
  const requests = [];
  const f = coordinatorFixture(async (_action, request) => {
    requests.push(structuredClone(request));
    return requests.length === 1 ? { error: { message: 'Fictional lost response' } } : { data: { ...receipt, replayed: true } };
  });
  let acknowledged = 0;
  assert.equal(await f.coordinator.runInventoryWorkflow('save_kitchen_layout', payload, () => { acknowledged++; }, [], opId), false);
  assert.deepEqual(f.dataRef.current.kitchenLayouts, []);
  assert.equal(acknowledged, 0);
  assert.equal(await f.coordinator.retryInventoryAdjustment(), true);
  assert.deepEqual(requests[0], requests[1]);
  assert.equal(requests[1].p_operation_id, opId);
  assert.deepEqual(f.dataRef.current.kitchenLayouts, [layout]);
  assert.deepEqual(f.dataRef.current.stock, [{ id: 'stock:a', closed: 3 }]);
  assert.deepEqual(f.reads, [[id]]);
  assert.equal(acknowledged, 1);
});
