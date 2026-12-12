import { optionalDate, requireCount, requireId } from '../domain/batchValidation.js';

export const BATCH_PLAN_RPC = 'apply_batch_plan_operation';
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function exact(value, keys) {
  return object(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function allocationTotal(allocations) {
  if (!Array.isArray(allocations) || !allocations.length) throw new TypeError('Expected allocations');
  const seen = new Set();
  let total = 0;
  for (const entry of allocations) {
    if (!exact(entry, ['batchId', 'medium', 'small']) || seen.has(requireId(entry.batchId))) throw new TypeError('Invalid allocation');
    seen.add(entry.batchId);
    const count = requireCount(requireCount(entry.medium) + requireCount(entry.small));
    if (!count) throw new RangeError('Empty allocation');
    total = requireCount(total + count);
  }
  return total;
}
export function validateBatchPlanPayload(payload) {
  if (!object(payload) || payload.domainVersion !== 2 || !['save', 'cancel', 'complete'].includes(payload.action) || !optionalDate(payload.date)) throw new TypeError('Invalid plan operation');
  const keys = ['domainVersion', 'action', 'date', 'expected'];
  if (payload.action === 'save') keys.push('recipeId', 'allocations');
  if (!exact(payload, keys)) throw new TypeError('Invalid plan operation fields');
  if (payload.expected !== null) {
    const plan = payload.expected;
    if (!object(plan) || plan.id !== 'plan:' + payload.date || plan.date !== payload.date || plan.done !== false) throw new TypeError('Invalid expected plan');
    requireId(plan.recipeId);
    if (allocationTotal(plan.allocations) !== plan.portions) throw new RangeError('Invalid expected plan total');
  } else if (payload.action !== 'save') throw new TypeError('Expected active plan');
  if (payload.action === 'save') {
    requireId(payload.recipeId);
    allocationTotal(payload.allocations);
  }
  return payload;
}
export function createBatchPlanWorkflow(householdId, payload, operationId = crypto.randomUUID()) {
  if (!uuid(householdId) || !uuid(operationId)) throw new TypeError('Invalid operation identity');
  const copy = structuredClone(payload);
  validateBatchPlanPayload(copy);
  return { workflow: BATCH_PLAN_RPC, confirmed: false, request: { p_household_id: householdId, p_operation_id: operationId, p_payload: copy } };
}
export function validateBatchPlanReceipt(operation, receipt) {
  const { p_operation_id: operationId, p_payload: payload } = operation.request;
  validateBatchPlanPayload(payload);
  if (operation.workflow !== BATCH_PLAN_RPC || !uuid(operationId) || !object(receipt) || receipt.action !== BATCH_PLAN_RPC || receipt.domainVersion !== 2 || typeof receipt.replayed !== 'boolean' || !Array.isArray(receipt.records)) throw new Error('Invalid plan receipt');
  const expected = new Map([['plan:' + payload.date, 'plan']]);
  if (payload.action === 'complete') payload.expected.allocations.forEach((entry, index) => {
    expected.set(entry.batchId, 'cooked_batch');
    expected.set('plan-operation:' + operationId + ':' + (index + 1), 'log');
  });
  const actual = new Map();
  for (const row of receipt.records) {
    if (!object(row) || actual.has(row.id) || expected.get(row.id) !== row.kind || !expected.has(row.id)) throw new Error('Invalid plan receipt record');
    actual.set(row.id, row.kind);
  }
  if (actual.size !== expected.size) throw new Error('Incomplete plan receipt');
  return actual;
}
