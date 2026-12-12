import { requireCount, requireId } from '../domain/batchValidation.js';

export const COOKED_BATCH_RPC = 'apply_cooked_batch_operation';
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fields = { consume: ['batchId', 'size', 'quantity'], move: ['batchId', 'medium', 'small', 'location', 'box', 'expected'] };

export function validateCookedBatchPayload(payload) {
  if (!object(payload) || payload.domainVersion !== 2 || !Object.hasOwn(fields, payload.action)) throw new TypeError('Invalid cooked batch operation');
  const keys = ['domainVersion', 'action', 'recipeId', ...fields[payload.action]];
  if (Object.keys(payload).length !== keys.length || keys.some(key => !Object.hasOwn(payload, key))) throw new TypeError('Invalid cooked operation fields');
  requireId(payload.recipeId);
  if (payload.action === 'consume') {
    if (payload.batchId !== null) requireId(payload.batchId);
    if (!['M', 'S'].includes(payload.size) || !requireCount(payload.quantity)) throw new RangeError('Invalid portion quantity');
  } else {
    requireId(payload.batchId);
    requireId(payload.location);
    if (typeof payload.box !== 'string' || !object(payload.expected) || payload.expected.id !== payload.batchId || payload.expected.recipeId !== payload.recipeId) throw new TypeError('Invalid expected batch');
    requireCount(requireCount(payload.expected.medium) + requireCount(payload.expected.small));
    if (!requireCount(requireCount(payload.medium) + requireCount(payload.small)) || payload.medium > payload.expected.medium || payload.small > payload.expected.small ||
      (payload.location === payload.expected.location && payload.box === (payload.expected.box ?? ''))) throw new RangeError('Invalid transfer');
  }
  return payload;
}

export function createCookedBatchWorkflow(householdId, payload, operationId = crypto.randomUUID()) {
  if (!uuid(householdId) || !uuid(operationId)) throw new TypeError('Invalid operation identity');
  const copy = structuredClone(payload);
  validateCookedBatchPayload(copy);
  return { workflow: COOKED_BATCH_RPC, confirmed: false, request: { p_household_id: householdId, p_operation_id: operationId, p_payload: copy } };
}

export function validateCookedBatchReceipt(operation, receipt) {
  const { p_operation_id: operationId, p_payload: payload } = operation.request;
  validateCookedBatchPayload(payload);
  if (operation.workflow !== COOKED_BATCH_RPC || !uuid(operationId) || !object(receipt) || receipt.action !== COOKED_BATCH_RPC || receipt.domainVersion !== 2 || typeof receipt.replayed !== 'boolean' || !Array.isArray(receipt.records)) throw new Error('Invalid cooked batch receipt');
  const records = new Map();
  const batches = new Set();
  const movements = new Set();
  const childId = 'cooked-batch:' + operationId;
  const prefix = 'cooked-operation:' + operationId + ':';
  for (const row of receipt.records) {
    if (!object(row) || typeof row.id !== 'string' || !row.id.trim() || records.has(row.id)) throw new Error('Invalid receipt record');
    if (row.kind === 'cooked_batch') batches.add(row.id);
    else if (row.kind === 'log') {
      const suffix = row.id.slice(prefix.length);
      if (!row.id.startsWith(prefix) || !/^[1-9]\d*$/.test(suffix) || !Number.isSafeInteger(Number(suffix))) throw new Error('Invalid movement ID');
      movements.add(Number(suffix));
    } else throw new Error('Invalid cooked receipt kind');
    records.set(row.id, row.kind);
  }
  const exact = ids => ids.length === batches.size && ids.every(id => batches.has(id));
  if (payload.action === 'move') {
    const split = payload.medium !== payload.expected.medium || payload.small !== payload.expected.small;
    if (!exact(split ? [payload.batchId, childId] : [payload.batchId]) || movements.size !== 1) throw new Error('Invalid transfer receipt');
  } else if (!batches.size || batches.has(childId) || movements.size !== batches.size || (payload.batchId !== null && !exact([payload.batchId]))) throw new Error('Invalid consumption receipt');
  for (let i = 1; i <= movements.size; i++) if (!movements.has(i)) throw new Error('Missing movement');
  return records;
}
