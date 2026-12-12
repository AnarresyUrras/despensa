import { test } from 'vitest';
import assert from 'node:assert/strict';
import { deriveBatchShoppingRequirements, projectBatchShopping } from '../../src/domain/batchShopping.js';
import { createBatchPurchaseWorkflow, validateBatchPurchaseReceipt } from '../../src/services/batchPurchaseWorkflow.js';
import { createInventoryOutboxDraft, createOutboxScope, outboxScopeKey } from '../../src/services/outbox/operationContract.js';
import { submitOutboxOperation } from '../../src/services/outbox/operationExecutor.js';
import { createOutboxWorker } from '../../src/services/outbox/outboxWorker.js';
const scope = createOutboxScope('https://fictional.example', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002');
const op = '00000000-0000-4000-8000-000000000003';
const day = '2026-12-11';
const source = () => ({ products: [{ id: 'rice', name: 'Rice', unit: 'Packungen', min: 2 }], stockBatches: [
  { id: 'old', productId: 'rice', closed: 8, opened: 0, expiry: '2026-12-10' },
  { id: 'fresh', productId: 'rice', closed: 1, opened: 1, expiry: day }
], recipes: [{ id: 'soup', ingredients: [{ productId: 'rice', qty: 3 }, { name: 'Salt', qty: 1 }] }], cooks: [{ recipeId: 'soup' }], shopping: [] });
const payload = { domainVersion: 2, productId: 'rice', quantity: 3, unit: 'Packungen', expiry: null, location: 'A', notes: '', shop: 'Test shop', totalCents: 499, requirementQuantity: 3 };
const make = p => createBatchPurchaseWorkflow(scope.householdId, p, op);
const receipt = { action: 'register_batch_purchase', domainVersion: 2, replayed: false, records: [
  { id: 'stock-batch:' + op, kind: 'stock_batch' }, { id: 'stock-operation:' + op + ':1', kind: 'log' },
  { id: 'purchase:' + op, kind: 'purchase' }, { id: 'bought:' + op, kind: 'shopping' }
] };
test('requirements exclude expired batches and sum scheduled ingredients with minimum stock', () => {
  const data = source(); const before = structuredClone(data);
  assert.deepEqual(deriveBatchShoppingRequirements(data, day).map(x => [x.id, x.qty]), [['auto:rice', 3], ['rez:salt', 1]]);
  assert.deepEqual(data, before);
});
test('unknown product references fail rather than matching by name', () => {
  const data = source(); data.recipes[0].ingredients[0].productId = 'unknown';
  assert.throws(() => deriveBatchShoppingRequirements(data, day));
});
test('projection respects dismissal, invalidation and purchase history without persisting derived rows', () => {
  const data = source(); data.shopping = [{ id: 'check:auto:rice', checkedFor: 'auto:rice', qty: 3, unit: 'Packungen', invalidated: true },
    { id: 'dismiss:rez:salt', dismissalFor: 'rez:salt', dismissedUntil: 100 }, { id: 'bought:old', done: true, auto: true }];
  assert.deepEqual(projectBatchShopping(data, day, 99).map(x => [x.id, x.checked]), [['bought:old', undefined], ['auto:rice', false]]);
  assert.equal(projectBatchShopping(data, day, 100).length, 3);
  assert.equal(data.shopping.length, 3);
});
test('valid checks require matching unit and sufficient quantity', () => {
  const data = source(); data.shopping = [{ id: 'check:auto:rice', checkedFor: 'auto:rice', qty: 3, unit: 'Packungen' }];
  assert.equal(projectBatchShopping(data, day, 0)[0].checked, true);
  data.shopping[0].qty = 2;
  assert.equal(projectBatchShopping(data, day, 0)[0].checked, false);
});
test('purchase intent freezes exact cents, product identity and expected requirement', () => {
  const input = structuredClone(payload); const draft = createInventoryOutboxDraft(scope, make(input), 1);
  input.totalCents = 1; assert.deepEqual(draft.payload.request.p_payload, payload);
  assert.equal(Object.isFrozen(draft.payload.request.p_payload), true);
});
test('purchase rejects fractional cents, invalid dates and empty quantities', () => {
  for (const patch of [{totalCents: 1.5}, {totalCents: -1}, {quantity: 0}, {expiry: '2026-02-30'}, {requirementQuantity: 0}, {shop: ''}, {unit: 'kg'}]) assert.throws(() => make({...payload, ...patch}));
});
test('receipt proves batch, movement, expense and shopping history together', () => {
  assert.equal(validateBatchPurchaseReceipt(make(payload), receipt).size, 4);
  for (const record of receipt.records) assert.throws(() => validateBatchPurchaseReceipt(make(payload), {...receipt, records: receipt.records.filter(x => x !== record)}));
  assert.throws(() => validateBatchPurchaseReceipt(make(payload), {...receipt, records: [...receipt.records, receipt.records[0]]}));
});
test('unplanned purchase does not fabricate a confirmed shopping requirement', () => {
  const p = {...payload, requirementQuantity: null};
  assert.equal(validateBatchPurchaseReceipt(make(p), {...receipt, records: receipt.records.slice(0, 3)}).size, 3);
  assert.throws(() => validateBatchPurchaseReceipt(make(p), receipt));
});
test('legacy purchased stock history remains visible without colliding with an active requirement', () => {
  const data = source(); data.shopping = [{ id: 'auto:rice', stockId: 'rice', done: true, auto: true, qty: 1 }];
  assert.deepEqual(projectBatchShopping(data, day, 0).map(x => x.id), ['bought:legacy:auto:rice', 'auto:rice', 'rez:salt']);
  assert.equal(data.shopping[0].id, 'auto:rice');
});
test('executor blocks unready v2 and submits the immutable purchase only when ready', async () => {
  const record = { ...createInventoryOutboxDraft(scope, make(payload), 1), status: 'processing', scopeKey: outboxScopeKey(scope), revision: 0 };
  const calls = [];
  const context = { scope, isCurrent: () => true, client: { async rpc(name, args) { calls.push([name, args]); return { data: receipt }; } } };
  await assert.rejects(submitOutboxOperation(context, record), /version 2/);
  assert.deepEqual(calls, []);
  assert.deepEqual(await submitOutboxOperation({ ...context, domainV2Ready: true }, record), receipt);
  assert.deepEqual(calls, [['register_batch_purchase', record.payload.request]]);
});
test('worker does not dispatch a purchase to a legacy household', async () => {
  const record = { ...createInventoryOutboxDraft(scope, make(payload), 1), status: 'pending', scopeKey: outboxScopeKey(scope), revision: 0 };
  const calls = [];
  const worker = createOutboxWorker({ repository: { list: async () => [record], transition: async () => { throw new Error('Unexpected transition'); } }, locks: { request: async (_name, _opts, fn) => fn({}) }, context: { scope, isCurrent: () => true, domainV2Ready: true, verifyAuthorization: async () => true, reconcileConfirmed: async () => true, client: { async rpc(name) { calls.push(name); return { data: { householdId: scope.householdId, domainVersion: 1 } }; } } } });
  assert.equal((await worker.processNext()).outcome, 'domain_v2_unavailable');
  assert.deepEqual(calls, ['get_household_domain_state']);
});
