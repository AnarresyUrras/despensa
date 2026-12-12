import { requireId, requireCount, optionalDate } from '../domain/batchValidation.js';

export const BATCH_COOKING_RPC = 'complete_batch_cooking';

const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exactKeys = (value, keys) => object(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const keys = ['domainVersion', 'recipeId', 'cookId', 'medium', 'small', 'preparedOn', 'frozenOn', 'location', 'box'];

export function validateBatchCookingPayload(payload) {
  if (!exactKeys(payload, keys) || payload.domainVersion !== 2) throw new TypeError('Invalid batch cooking payload');
  requireId(payload.recipeId);
  if (payload.cookId !== null) requireId(payload.cookId);
  requireCount(payload.medium);
  requireCount(payload.small);
  const prepared = optionalDate(payload.preparedOn);
  const frozen = optionalDate(payload.frozenOn);
  if (!prepared || (frozen && frozen < prepared) || !Number.isSafeInteger(payload.medium + payload.small)) {
    throw new RangeError('Invalid cooking dates or quantities');
  }
  if ((payload.location !== null && (typeof payload.location !== 'string' || (payload.location !== '' && !payload.location.trim()))) ||
    typeof payload.box !== 'string' || (payload.frozenOn !== null && typeof payload.frozenOn !== 'string')) {
    throw new TypeError('Invalid cooking location or metadata');
  }
  return payload;
}

// The caller may supply an existing UUID for recovery, never a new UUID for retry.
export function createBatchCookingWorkflow(householdId, payload, operationId = crypto.randomUUID()) {
  if (!uuid(householdId) || !uuid(operationId)) throw new TypeError('Invalid cooking operation identity');
  const copy = structuredClone(payload);
  validateBatchCookingPayload(copy);
  return { workflow: BATCH_COOKING_RPC, confirmed: false,
    request: { p_household_id: householdId, p_operation_id: operationId, p_payload: copy } };
}

export function validateBatchCookingReceipt(operation, receipt) {
  const { p_operation_id: operationId, p_payload: payload } = operation.request;
  validateBatchCookingPayload(payload);
  if (operation.workflow !== BATCH_COOKING_RPC || !uuid(operationId) ||
    !object(receipt) || receipt.action !== BATCH_COOKING_RPC || receipt.domainVersion !== 2 ||
    typeof receipt.replayed !== 'boolean' || !Array.isArray(receipt.records) || receipt.records.length === 0 ||
    !Array.isArray(receipt.used) || receipt.used.some(value => typeof value !== 'string') ||
    !Array.isArray(receipt.missing) || receipt.missing.some(value => !object(value) ||
      (value.productId !== null && (typeof value.productId !== 'string' || !value.productId.trim())) ||
      typeof value.name !== 'string' || !value.name.trim() || !Number.isSafeInteger(value.qty) || value.qty <= 0)) {
    throw new Error('Invalid batch cooking receipt');
  }
  const records = new Map();
  const batchId = 'cooked-batch:' + operationId;
  const movementPrefix = 'batch-cooking:' + operationId + ':';
  const movements = new Set();
  for (const row of receipt.records) {
    if (!object(row) || typeof row.id !== 'string' || !row.id.trim() || records.has(row.id)) {
      throw new Error('Invalid batch cooking receipt records');
    }
    if (row.kind === 'cooked_batch') {
      if (row.id !== batchId || payload.medium + payload.small === 0) throw new Error('Unexpected cooked batch');
    } else if (row.kind === 'cook') {
      if (row.id !== payload.cookId) throw new Error('Unexpected cooking slot');
    } else if (row.kind === 'log') {
      const suffix = row.id.slice(movementPrefix.length);
      if (!row.id.startsWith(movementPrefix) || !/^[1-9]\d*$/.test(suffix) || !Number.isSafeInteger(Number(suffix))) {
        throw new Error('Unexpected cooking movement');
      }
      movements.add(Number(suffix));
    } else if (row.kind === 'shopping') {
      if (!['check:auto:', 'check:rez:', 'rez:'].some(prefix => row.id.startsWith(prefix) && row.id.length > prefix.length)) {
        throw new Error('Unexpected shopping decision');
      }
    } else if (row.kind !== 'stock_batch') {
      throw new Error('Unexpected batch cooking record kind');
    }
    records.set(row.id, row.kind);
  }
  const affectedBatches = [...records.values()].filter(kind => kind === 'stock_batch' || kind === 'cooked_batch').length;
  if (movements.size < affectedBatches ||
      (payload.medium + payload.small > 0 && records.get(batchId) !== 'cooked_batch') ||
      (payload.cookId !== null && records.get(payload.cookId) !== 'cook')) throw new Error('Missing batch cooking receipt records');
  for (let i = 1; i <= movements.size; i++) {
    if (!movements.has(i)) throw new Error('Incomplete cooking movement sequence');
  }
  return records;
}
