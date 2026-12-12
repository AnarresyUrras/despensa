import { test } from 'vitest';
import assert from 'node:assert/strict';
import { buildVersionedInventoryCommand } from '../../src/features/household/versionedInventoryCommands.js';
import { createVersionedWriteCoordinator } from '../../src/features/sync/versionedWriteCoordinator.js';
import { createOutboxScope } from '../../src/services/outbox/operationContract.js';
const scope = createOutboxScope('https://fictional.example', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002');
const id = '00000000-0000-4000-8000-000000000003';
const row = (kind, data) => ({ kind, id: data.id, data });
const fixture = () => ({ domainVersion: 2, rows: [row('product', { id: 'p', unit: 'Dosen' }), row('stock_batch', { id: 's', productId: 'p', closed: 3, opened: 1, location: 'A' }), row('recipe', { id: 'r' }), row('cooked_batch', { id: 'b', recipeId: 'r', medium: 3, small: 2, preparedOn: '2026-12-01', location: 'A' }), row('plan', { id: 'plan:2026-12-12', recipeId: 'r', date: '2026-12-12', done: false, portions: 1, allocations: [{ batchId: 'b', medium: 1, small: 0 }] })] });
const build = (snapshot, command) => buildVersionedInventoryCommand(scope.householdId, snapshot, command, id);
const move = { type: 'stock', payload: { action: 'move', productId: 'p', batchId: 's', closed: 2, opened: 0, location: 'B' } };
test('stock transfer uses the original stored batch as its precondition', () => {
  const snapshot = fixture();
  const operation = build(snapshot, move);
  assert.deepEqual(operation.request.p_payload.expected, snapshot.rows[1].data);
  assert.notEqual(operation.request.p_payload.expected, snapshot.rows[1].data);
  assert.equal(operation.request.p_operation_id, id);
});
test('a product or batch that disappeared cannot be submitted', () => {
  const snapshot = fixture();
  snapshot.rows.splice(1, 1);
  assert.throws(() => build(snapshot, move));
});
test('plan changes release their own allocation and keep the exact expected plan', () => {
  const snapshot = fixture();
  const payload = build(snapshot, { type: 'plan', payload: { action: 'save', date: '2026-12-12', recipeId: 'r', medium: 3, small: 1 } }).request.p_payload;
  assert.deepEqual(payload.expected, snapshot.rows[4].data);
  assert.deepEqual(payload.allocations, [{ batchId: 'b', medium: 3, small: 1 }]);
  assert.throws(() => build(snapshot, { type: 'plan', payload: { action: 'save', date: '2026-12-13', recipeId: 'r', medium: 3, small: 0 } }));
});
test('purchase uses the stable product unit and exact cents', () => {
  const payload = build(fixture(), { type: 'purchase', payload: { productId: 'p', quantity: 2, totalCents: 349, requirementQuantity: 3, shop: 'Shop', expiry: null, location: 'A', notes: '' } }).request.p_payload;
  assert.equal(payload.unit, 'Dosen');
  assert.equal(payload.totalCents, 349);
  assert.equal(payload.requirementQuantity, 3);
});
function coordinatorFixture({ queued = [], available = true, changeDuringList = false, acceptActive = true, failAccept = false } = {}) {
  let locked = false;
  let revision = 1;
  let current = true;
  const calls = [];
  const snapshot = fixture();
  let records = [...queued];
  const repository = { async list() { if (changeDuringList) revision++; return records; }, async transition() { assert.equal(locked, true); calls.push('retry'); } };
  const runtime = {
    prepareInventory(operation) { return operation; },
    async accept(operation) { assert.equal(locked, true); calls.push('accept'); if (failAccept) throw new Error('Storage failure'); records = [{ operationId: operation.request.p_operation_id, status: 'pending', sequence: 1 }]; return { active: acceptActive }; },
    async processNext() { assert.equal(locked, false); calls.push('process'); if (!records.length) return { outcome: 'idle' }; records = []; return { outcome: 'completed' }; }
  };
  const coordinator = createVersionedWriteCoordinator({ repository, runtime, scope, isCurrent: () => current, getSnapshot: () => structuredClone(snapshot), getRevision: () => revision, locks: { async request(_name, _opts, cb) { locked = available; try { return await cb(available ? {} : null); } finally { locked = false; } } } });
  return { coordinator, snapshot, calls, deactivate: () => { current = false; }, operation: build(snapshot, move) };
}
test('admission persists before dispatch and then drains the queue', async () => {
  const f = coordinatorFixture();
  assert.equal((await f.coordinator.submit(f.operation, f.snapshot)).outcome, 'idle');
  assert.deepEqual(f.calls, ['accept', 'process', 'process']);
});
test('a queued intention prevents admitting another operation', async () => {
  const f = coordinatorFixture({ queued: [{ status: 'domain_review', sequence: 1 }] });
  await assert.rejects(() => f.coordinator.submit(f.operation, f.snapshot));
  assert.deepEqual(f.calls, []);
});
test('revision changes during admission prevent any write', async () => {
  const f = coordinatorFixture({ changeDuringList: true });
  await assert.rejects(() => f.coordinator.submit(f.operation, f.snapshot));
  assert.deepEqual(f.calls, []);
});
test('a stale displayed snapshot cannot submit an operation', async () => {
  const f = coordinatorFixture();
  await assert.rejects(() => f.coordinator.submit(f.operation, { ...f.snapshot, rows: [] }));
  assert.deepEqual(f.calls, []);
});
test('lock contention prevents acceptance and dispatch', async () => {
  const f = coordinatorFixture({ available: false });
  await assert.rejects(() => f.coordinator.submit(f.operation, f.snapshot));
  assert.deepEqual(f.calls, []);
});
test('storage error or inactive acceptance never sends a mutation', async () => {
  for (const options of [{ failAccept: true }, { acceptActive: false }]) {
    const f = coordinatorFixture(options);
    await assert.rejects(() => f.coordinator.submit(f.operation, f.snapshot));
    assert.deepEqual(f.calls, ['accept']);
  }
});
test('a changed session cannot resume the queue', async () => {
  const f = coordinatorFixture(); f.deactivate();
  await assert.rejects(() => f.coordinator.resume());
  assert.deepEqual(f.calls, []);
});
