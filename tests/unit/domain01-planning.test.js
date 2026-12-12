import { test } from 'vitest';
import assert from 'node:assert/strict';
import { allocatePlanPortions } from '../../src/domain/batchPlanning.js';
import { createBatchPlanWorkflow, validateBatchPlanReceipt } from '../../src/services/batchPlanWorkflow.js';
import { createInventoryOutboxDraft, createOutboxScope, outboxScopeKey } from '../../src/services/outbox/operationContract.js';
import { submitOutboxOperation } from '../../src/services/outbox/operationExecutor.js';
import { createOutboxWorker } from '../../src/services/outbox/outboxWorker.js';

const date = '2027-01-01';
const scope = createOutboxScope('https://fictional.example', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002');
const opId = '00000000-0000-4000-8000-000000000003';
const allocation = (batchId, medium, small) => ({ batchId, medium, small });
const plan = { id: 'plan:' + date, date, recipeId: 'soup', done: false, portions: 3, allocations: [allocation('early', 2, 1)] };
const source = () => ({ recipes: [{ id: 'soup' }], cookedBatches: [
  { id: 'late', recipeId: 'soup', medium: 4, small: 1, preparedOn: '2026-02-01' },
  { id: 'early', recipeId: 'soup', medium: 3, small: 2, preparedOn: '2026-01-01' }
], plan: [structuredClone(plan)] });
const save = { domainVersion: 2, action: 'save', date, expected: null, recipeId: 'soup', allocations: [allocation('early', 2, 1)] };
const make = payload => createBatchPlanWorkflow(scope.householdId, payload, opId);
const receipt = { action: 'apply_batch_plan_operation', domainVersion: 2, replayed: false, records: [{ id: plan.id, kind: 'plan' }] };

test('allocates oldest free portions by size and does not mutate the source', () => {
  const data = source(); const before = structuredClone(data);
  assert.deepEqual(allocatePlanPortions(data, { recipeId: 'soup', date: '2027-01-02', medium: 3, small: 2 }), [allocation('early', 1, 1), allocation('late', 2, 1)]);
  assert.deepEqual(data, before);
});
test('editing releases only the original reservation', () => {
  assert.deepEqual(allocatePlanPortions(source(), { recipeId: 'soup', date, medium: 3, small: 2 }), [allocation('early', 3, 2)]);
});
test('rejects insufficient portions, invalid dates and completed plans', () => {
  const data = source();
  assert.throws(() => allocatePlanPortions(data, { recipeId: 'soup', date: '2027-01-02', medium: 6, small: 0 }), /Insufficient/);
  assert.throws(() => allocatePlanPortions(data, { recipeId: 'soup', date: '2027-02-30', medium: 1, small: 0 }));
  data.plan[0].done = true;
  assert.throws(() => allocatePlanPortions(data, { recipeId: 'soup', date, medium: 1, small: 0 }), /Completed/);
});
test('rejects inconsistent existing reservations rather than reallocating silently', () => {
  const data = source(); data.plan[0].allocations[0].medium = 4; data.plan[0].portions = 5;
  assert.throws(() => allocatePlanPortions(data, { recipeId: 'soup', date, medium: 1, small: 0 }));
});
test('admission freezes the exact reservation and checks malformed allocations', () => {
  const payload = structuredClone(save); const draft = createInventoryOutboxDraft(scope, make(payload), 1);
  payload.allocations[0].medium = 100;
  assert.deepEqual(draft.payload.request.p_payload, save);
  assert.equal(Object.isFrozen(draft.payload.request.p_payload.allocations[0]), true);
  for (const allocations of [[], [allocation('early', 0, 0)], [allocation('early', 1, 0), allocation('early', 0, 1)], [allocation('early', -1, 1)]]) assert.throws(() => make({ ...save, allocations }));
  assert.throws(() => make({ domainVersion: 2, action: 'cancel', date, expected: null }));
});
test('completion receipts require exactly the reserved batches and movements', () => {
  const op = make({ domainVersion: 2, action: 'complete', date, expected: plan });
  const records = [...receipt.records, { id: 'early', kind: 'cooked_batch' }, { id: 'plan-operation:' + opId + ':1', kind: 'log' }];
  assert.equal(validateBatchPlanReceipt(op, { ...receipt, records }).size, 3);
  assert.throws(() => validateBatchPlanReceipt(op, receipt));
  assert.throws(() => validateBatchPlanReceipt(op, { ...receipt, records: [...records, records[0]] }));
  assert.throws(() => validateBatchPlanReceipt(op, { ...receipt, records: [records[0], { id: 'late', kind: 'cooked_batch' }, records[2]] }));
});
test('executor blocks unready v2 and forwards exact plan payload when ready', async () => {
  const record = { ...createInventoryOutboxDraft(scope, make(save), 1), status: 'processing', scopeKey: outboxScopeKey(scope), revision: 0 };
  const calls = [];
  const context = { scope, isCurrent: () => true, client: { async rpc(name, args) { calls.push([name, args]); return { data: receipt }; } } };
  await assert.rejects(submitOutboxOperation(context, record), /version 2/);
  assert.deepEqual(calls, []);
  assert.deepEqual(await submitOutboxOperation({ ...context, domainV2Ready: true }, record), receipt);
  assert.deepEqual(calls, [['apply_batch_plan_operation', record.payload.request]]);
});
test('worker does not dispatch a plan to a legacy household', async () => {
  const record = { ...createInventoryOutboxDraft(scope, make(save), 1), status: 'pending', scopeKey: outboxScopeKey(scope), revision: 0 };
  const calls = [];
  const worker = createOutboxWorker({ repository: { list: async () => [record], transition: async () => { throw new Error('Unexpected transition'); } }, locks: { request: async (_name, _opts, fn) => fn({}) }, context: { scope, isCurrent: () => true, domainV2Ready: true, verifyAuthorization: async () => true, reconcileConfirmed: async () => true, client: { async rpc(name) { calls.push(name); return { data: { householdId: scope.householdId, domainVersion: 1 } }; } } } });
  assert.equal((await worker.processNext()).outcome, 'domain_v2_unavailable');
  assert.deepEqual(calls, ['get_household_domain_state']);
});
