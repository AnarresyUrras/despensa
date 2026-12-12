import { test } from 'vitest';
import assert from 'node:assert/strict';
import { reconcileLegacyOperation, readHouseholdDomainState } from '../../src/services/outbox/domainReconciliation.js';

const scope = {
  projectScope: 'https://example.supabase.co',
  userId: '00000000-0000-4000-8000-000000000001',
  householdId: '00000000-0000-4000-8000-000000000002'
};
const operationId = '00000000-0000-4000-8000-000000000003';
const request = { p_household_id: scope.householdId, p_operation_id: operationId };
const state = { householdId: scope.householdId, domainVersion: 2 };
const adjustment = () => ({ ...scope, schemaVersion: 1, operationId, type: 'inventory_adjustment', payload: {
  rpc: 'adjust_inventory_quantity', request: { ...request, p_item_id: 'stock-1', p_quantity: 'closed', p_delta: -1 }
} });
const workflow = (rpc, type = 'inventory_workflow') => ({ ...scope, schemaVersion: 1, operationId, type, payload: {
  rpc, request: { ...request, p_payload: { changes: [{ id: 'item-1', next: null }] } }
} });
function client(replies) {
  const calls = [];
  return { calls, async rpc(name, args) { calls.push([name, args]); return replies.shift(); } };
}
const ok = data => ({ data, error: null });
const receipt = status => ok({ ...state, operationId, status });
const current = () => true;

test('reads and verifies the household domain state', async () => {
  const db = client([ok(state)]);
  assert.deepEqual(await readHouseholdDomainState(db, scope, current), state);
  assert.deepEqual(db.calls, [['get_household_domain_state', { p_household_id: scope.householdId }]]);
});
test('uses the exact adjustment ledger request and does not send a write', async () => {
  const entry = adjustment();
  const original = JSON.stringify(entry);
  const db = client([ok(state), receipt('committed')]);
  assert.equal((await reconcileLegacyOperation(db, scope, entry, current)).status, 'committed');
  assert.deepEqual(db.calls[1], ['get_household_operation_status', { ...request, p_request: {
    item_id: 'stock-1', quantity: 'closed', delta: -1
  } }]);
  assert.equal(JSON.stringify(entry), original);
  assert.equal(db.calls.length, 2);
});
for (const [rpc, type] of [['apply_household_mutation', 'household_mutation'], ['complete_outbox_meal_plan', 'inventory_workflow'], ['confirm_shopping_purchase', 'inventory_workflow'],
  ['complete_cooking', 'inventory_workflow'],
  ['register_purchase', 'inventory_workflow'],
  ['set_shopping_done', 'inventory_workflow'],
  ['recook_meal', 'inventory_workflow'],
  ['create_cooked_meal', 'inventory_workflow'],
  ['edit_inventory_item', 'inventory_workflow'],
  ['delete_inventory_item', 'inventory_workflow'],
  ['create_stock', 'inventory_workflow'],
  ['add_catalog_stock', 'inventory_workflow']]) {
  test(`uses the exact ${rpc} ledger envelope`, async () => {
    const entry = workflow(rpc, type);
    const db = client([ok(state), receipt('committed')]);
    assert.equal((await reconcileLegacyOperation(db, scope, entry, current)).status, 'committed');
    assert.deepEqual(db.calls[1][1].p_request, { action: rpc, payload: entry.payload.request.p_payload });
  });
}
test('an absent receipt requires review rather than replay', async () => {
  const db = client([ok(state), receipt('not_found')]);
  assert.equal((await reconcileLegacyOperation(db, scope, adjustment(), current)).status, 'review_required');
  assert.equal(db.calls.length, 2);
});
test('a legacy household stays on the existing path without a receipt lookup', async () => {
  const db = client([ok({ ...state, domainVersion: 1 })]);
  assert.equal((await reconcileLegacyOperation(db, scope, adjustment(), current)).status, 'legacy_domain');
  assert.equal(db.calls.length, 1);
});
test('an unverified workflow requires review without constructing a guessed receipt', async () => {
  const db = client([ok(state)]);
  assert.equal((await reconcileLegacyOperation(db, scope, workflow('unrecognized_workflow'), current)).status, 'review_required');
  assert.equal(db.calls.length, 1);
});
test('scope and request identity mismatches never reach the server', async () => {
  const db = client([]);
  const entry = adjustment();
  await assert.rejects(reconcileLegacyOperation(db, { ...scope, userId: 'different' }, entry, current));
  entry.payload.request.p_operation_id = scope.userId;
  await assert.rejects(reconcileLegacyOperation(db, scope, entry, current));
  assert.equal(db.calls.length, 0);
});
test('invalid server versions and receipt identity mismatches are rejected', async () => {
  await assert.rejects(readHouseholdDomainState(client([ok({ ...state, domainVersion: 3 })]), scope, current));
  for (const change of [{ householdId: scope.userId }, { operationId: scope.userId }, { domainVersion: 1 }, { status: 'unknown' }]) {
    const db = client([ok(state), ok({ ...state, operationId, status: 'committed', ...change })]);
    await assert.rejects(reconcileLegacyOperation(db, scope, adjustment(), current));
  }
});
test('server and session errors do not produce a committed decision', async () => {
  const db = client([ok(state), { data: null, error: new Error('denied') }]);
  await assert.rejects(reconcileLegacyOperation(db, scope, adjustment(), current), /denied/);
  const switched = client([ok(state)]);
  let checks = 0;
  await assert.rejects(reconcileLegacyOperation(switched, scope, adjustment(), () => ++checks === 1), /session/i);
  assert.equal(switched.calls.length, 1);
});
test('a mismatched entry type or additional request field cannot be acknowledged', async () => {
  const entry = adjustment();
  entry.payload.request.p_extra = true;
  const db = client([ok(state)]);
  await assert.rejects(reconcileLegacyOperation(db, scope, entry, current));
  const wrongType = workflow('apply_household_mutation');
  await assert.rejects(reconcileLegacyOperation(client([ok(state)]), scope, wrongType, current));
});
