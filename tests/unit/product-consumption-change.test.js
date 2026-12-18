import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createConsumptionDraft, buildProductConsumptionChange, consumptionDraftForUnit } from '../../src/domain/inventory/productConsumptionChange.js';
import { createInventoryActions } from '../../src/features/inventory/inventoryActions.js';
import { createBarcodeActions } from '../../src/features/inventory/barcodeActions.js';
import { createInventoryWorkflow, confirmInventoryWorkflow } from '../../src/services/inventoryWorkflows.js';
import { createInventoryOutboxDraft, createOutboxScope } from '../../src/services/outbox/operationContract.js';

const rule = { startDate: '2026-01-01', quantity: 2, interval: 1, intervalUnit: 'day', minimumStock: 12, enabled: true, notificationsEnabled: true };
const existing = { ...rule, revision: 'r1', stockUnit: 'Dosen', processedOccurrences: 0 };
const draft = createConsumptionDraft('Dosen', '2026-01-01', existing);
const change = { expectedRevision: null, expectedUnit: 'Dosen', rule };
const stock = { id: 'food', name: 'Testfutter', location: 'Haustiere', unit: 'Dosen', closed: 48, opened: 0, min: 0, expiry: '', notes: '', ean: '' };
const hid = '00000000-0000-4000-8000-000000000001';
const user = '00000000-0000-4000-8000-000000000002';
const opId = '00000000-0000-4000-8000-000000000003';

function build(overrides = {}) {
  return buildProductConsumptionChange({ draft, unit: 'Dosen', available: true, ...overrides });
}

test('unchecked, untouched and unchanged rules do not change existing product semantics', () => {
  assert.equal(build({ draft: undefined, rule: existing }), undefined);
  assert.equal(build({ draft: null, rule: null, available: false }), undefined);
  assert.equal(build({ rule: existing, available: false }), undefined);
});
test('create, update, pause and remove use a precise server contract', () => {
  assert.deepEqual(build(), change);
  assert.deepEqual(build({ rule: existing, draft: { ...draft, enabled: false } }), { ...change, expectedRevision: 'r1', rule: { ...rule, enabled: false } });
  assert.deepEqual(build({ draft: null, rule: existing }), { ...change, expectedRevision: 'r1', rule: null });
});
test('invalid quantities, dates, preferences and offline changes fail closed', () => {
  for (const bad of [{ quantity: '0' }, { quantity: '1.5' }, { minimumStock: '-1' }, { interval: '' }, { startDate: '2026-02-30' }, { notificationsEnabled: undefined }]) {
    assert.throws(() => build({ draft: { ...draft, ...bad } }));
  }
  assert.throws(() => build({ available: false }));
  assert.throws(() => build({ draft: null, rule: existing, available: false }));
});
test('a changed unit requires reentered quantities and disables the old rule by default', () => {
  const adapted = consumptionDraftForUnit(draft, 'Stück');
  assert.equal(adapted.quantity, '');
  assert.equal(adapted.minimumStock, '');
  assert.equal(adapted.enabled, false);
  assert.throws(() => build({ rule: existing, unit: 'Stück' }));
  assert.deepEqual(build({ rule: existing, unit: 'Stück', draft: { ...adapted, quantity: '3', minimumStock: '4' } }),
    { expectedRevision: 'r1', expectedUnit: 'Stück', rule: { ...rule, quantity: 3, minimumStock: 4, enabled: false } });
});
function actions() {
  const calls = [];
  const deps = { supabase: {}, stockForm: { ...stock, locationId: 'pets' }, editing: { original: stock }, scanned: { ean: '123', name: 'Testfutter' }, scanQty: '3', scanLocationId: 'pets',
    dataRef: { current: { categories: [{ id: 'pets', name: 'Haustiere' }] } }, runInventoryWorkflow: (...args) => { calls.push(args); return true; },
    setStockForm: () => {}, setShowStockForm: () => {}, setScanned: () => {}, setMessage: () => {}, setEditing: () => {} };
  return { calls, inventory: createInventoryActions(deps), barcode: createBarcodeActions(deps) };
}
test('manual create and edit use the existing inventory workflow, not a second RPC', () => {
  const { inventory, calls } = actions();
  inventory.addStock({ preventDefault() {} }, change);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'create_stock');
  assert.deepEqual(calls[0][1].consumptionRuleChange, change);
  assert.equal(Object.hasOwn(calls[0][1].stock, 'consumptionRuleChange'), false);
  inventory.saveStock(stock.id, { ...stock, locationId: 'pets' }, { ...change, expectedRevision: 'r1', rule: null });
  assert.equal(calls.length, 2);
  assert.equal(calls[1][0], 'edit_inventory_item');
  assert.equal(calls[1][1].id, stock.id);
  assert.deepEqual(calls[1][1].consumptionRuleChange, { ...change, expectedRevision: 'r1', rule: null });
  inventory.saveStock(stock.id, { ...stock, locationId: 'pets' });
  assert.equal(Object.hasOwn(calls[2][1], 'consumptionRuleChange'), false);
});
test('new scanned products use the same atomic create contract', () => {
  const { barcode, calls } = actions();
  const scanChange = { ...change, expectedUnit: 'Packungen' };
  barcode.saveScanned(scanChange);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'create_stock');
  assert.equal(calls[0][1].stock.closed, 3);
  assert.deepEqual(calls[0][1].consumptionRuleChange, scanChange);
});
test('the outbox preserves the rule payload and operation ID; incomplete receipts are rejected', async () => {
  const payload = { stock, consumptionRuleChange: change };
  const operation = createInventoryWorkflow(hid, 'create_stock', payload, opId);
  const outbox = createInventoryOutboxDraft(createOutboxScope('https://example.invalid', user, hid), operation);
  assert.equal(outbox.operationId, opId);
  assert.deepEqual(outbox.payload.request.p_payload, payload);
  const receipt = { action: 'create_stock', records: [{ id: stock.id, kind: 'stock' }], used: [], missing: [], replayed: false };
  await assert.rejects(confirmInventoryWorkflow({ rpc: async () => ({ data: receipt }) }, operation), /Verbrauchsregel/);
  assert.equal(operation.confirmed, false);
  await assert.rejects(confirmInventoryWorkflow({ rpc: async () => ({ data: { ...receipt, records: [{ id: 'other', kind: 'stock' }], consumptionRuleApplied: true } }) }, operation), /Verbrauchsregel/);
  await confirmInventoryWorkflow({ rpc: async () => ({ data: { ...receipt, replayed: true, consumptionRuleApplied: true } }) }, operation);
  assert.equal(operation.confirmed, true);
});
