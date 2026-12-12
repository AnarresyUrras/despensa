import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createMasterDataWorkflow, validateMasterDataReceipt } from '../../src/services/masterDataWorkflow.js';
import { createInventoryOutboxDraft, createOutboxScope, outboxScopeKey } from '../../src/services/outbox/operationContract.js';
import { submitOutboxOperation } from '../../src/services/outbox/operationExecutor.js';
import { buildVersionedInventoryCommand } from '../../src/features/household/versionedInventoryCommands.js';
const scope = createOutboxScope('https://fictional.example','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002');
const id = '00000000-0000-4000-8000-000000000003';
const product = { id: 'rice', name: 'Rice', unit: 'Packungen', min: 2, ean: '', unknown: { retained: true } };
const create = { domainVersion: 2, kind: 'product', id: null, expected: null, changes: { name: 'Beans', unit: 'Dosen', min: 2, ean: '' } };
const op = payload => createMasterDataWorkflow(scope.householdId, payload, id);
const receipt = { action: 'save_domain_master_data', domainVersion: 2, replayed: false, records: [{ id: 'product:' + id, kind: 'product' }] };
const snapshot = { domainVersion: 2, rows: [{ id: 'rice', kind: 'product', data: product }] };
test('creates stable immutable outbox intention', () => {
  const payload = structuredClone(create);
  const operation = op(payload); payload.changes.name = 'Changed';
  const draft = createInventoryOutboxDraft(scope, operation, 1);
  assert.equal(draft.payload.request.p_payload.changes.name, 'Beans');
  assert.equal(draft.operationId, id);
  assert.equal(draft.payload.rpc, receipt.action);
});
test('edits using the complete authoritative record, without rewriting metadata', () => {
  const operation = buildVersionedInventoryCommand(scope.householdId, snapshot, { type: 'master', payload: { kind: 'product', id: 'rice', changes: { min: 3 } } }, id);
  assert.deepEqual(operation.request.p_payload.expected, product);
  assert.deepEqual(operation.request.p_payload.changes, { min: 3 });
  assert.equal(product.min, 2);
});
test('rejects identity, quantity, attachment and unit edits', () => {
  for (const changes of [{ id: 'bad' }, { closed: 3 }, { min: -1 }, { unit: 'Dosen' }, { photoPath: 'another/object' }]) {
    assert.throws(() => op({ ...create, id: 'rice', expected: product, changes }));
  }
  assert.throws(() => op({ ...create, changes: { ...create.changes, unit: 'kg' } }));
});
test('recipe creation accepts explicit linked and unlinked ingredients', () => {
  const changes = { name: 'Soup', category: '', recipeText: 'Cook', recipeUrl: '', ingredients: [{ productId: 'rice', name: 'Rice', qty: 2, unit: 'Packungen' }, { productId: null, name: 'Salt', qty: 1 }] };
  assert.doesNotThrow(() => op({ ...create, kind: 'recipe', changes }));
  assert.throws(() => op({ ...create, kind: 'recipe', changes: { ...changes, ingredients: [{ productId: null, name: '', qty: 0 }] } }));
  assert.throws(() => op({ ...create, kind: 'recipe', changes: { ...changes, recipeUrl: 'javascript:alert(1)' } }));
});
test('rejects missing references and incompatible linked ingredient units before admission', () => {
  const command = productId => ({ type: 'master', payload: { kind: 'recipe', id: null, changes: { name: 'Soup', category: '', recipeText: '', recipeUrl: '', ingredients: [{ productId, name: 'Rice', qty: 1, unit: 'Dosen' }] } } });
  assert.throws(() => buildVersionedInventoryCommand(scope.householdId, snapshot, command('missing'), id));
  assert.throws(() => buildVersionedInventoryCommand(scope.householdId, snapshot, command('rice'), id));
});
test('receipt must contain the exact entity and only allowed shopping effects', () => {
  assert.equal(validateMasterDataReceipt(op(create), receipt).get('product:' + id), 'product');
  for (const records of [[], [{ id: 'wrong', kind: 'product' }], [...receipt.records, ...receipt.records], [...receipt.records, { id: 'stock', kind: 'stock_batch' }]]) assert.throws(() => validateMasterDataReceipt(op(create), { ...receipt, records }));
});
test('executor cannot dispatch without versioned readiness and sends only the pinned RPC when ready', async () => {
  const draft = createInventoryOutboxDraft(scope, op(create), 1);
  const record = { ...draft, scopeKey: outboxScopeKey(scope), status: 'processing', attachments: [] };
  const calls = [];
  const context = { scope, isCurrent: () => true, client: { rpc: async (...args) => { calls.push(args); return { data: receipt }; } } };
  await assert.rejects(submitOutboxOperation(context, record));
  assert.equal(calls.length, 0);
  assert.deepEqual(await submitOutboxOperation({ ...context, domainV2Ready: true }, record), receipt);
  assert.deepEqual(calls, [[receipt.action, draft.payload.request]]);
});
