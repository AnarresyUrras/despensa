import { optionalDate, requireCount, requireId } from '../domain/batchValidation.js';
import { requireCompatibleStockUnit } from '../domain/stockBatches.js';

export const STOCK_BATCH_RPC = 'apply_stock_batch_operation';
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const base = ['domainVersion', 'action', 'productId'];
const fields = {
  receive: ['closed', 'opened', 'unit', 'expiry', 'location', 'notes'],
  open: ['batchId', 'quantity', 'which'],
  consume: ['batchId', 'quantity', 'which'],
  move: ['batchId', 'closed', 'opened', 'location', 'expected']
};

export function validateStockBatchPayload(payload) {
  const action = payload?.action;
  if (!object(payload) || payload.domainVersion !== 2 || !Object.hasOwn(fields, action)) throw new TypeError('Invalid stock operation');
  const keys = [...base, ...fields[action]];
  if (Object.keys(payload).length !== keys.length || keys.some(key => !Object.hasOwn(payload, key))) throw new TypeError('Invalid stock operation fields');
  requireId(payload.productId);
  if (action === 'receive' || action === 'move') {
    if (!requireCount(requireCount(payload.closed) + requireCount(payload.opened))) throw new RangeError('Empty stock operation');
  }
  if (action === 'receive') {
    requireCompatibleStockUnit(payload.unit, payload.unit);
    optionalDate(payload.expiry);
    if ((payload.location !== null && (typeof payload.location !== 'string' || (payload.location !== '' && !payload.location.trim()))) ||
      typeof payload.notes !== 'string') throw new TypeError('Invalid stock metadata');
  } else if (action === 'move') {
    requireId(payload.batchId);
    requireId(payload.location);
    if (!object(payload.expected) || payload.expected.id !== payload.batchId || payload.expected.productId !== payload.productId) throw new TypeError('Invalid expected batch');
    requireCount(requireCount(payload.expected.closed) + requireCount(payload.expected.opened));
    if (payload.closed > payload.expected.closed || payload.opened > payload.expected.opened || payload.location === payload.expected.location) throw new RangeError('Invalid stock transfer');
  } else {
    if (payload.batchId !== null) requireId(payload.batchId);
    if (!requireCount(payload.quantity) || !['closed', 'opened'].includes(payload.which) || (action === 'open' && payload.which !== 'closed')) throw new RangeError('Invalid stock quantity');
  }
  return payload;
}

export function createStockBatchWorkflow(householdId, payload, operationId = crypto.randomUUID()) {
  if (!uuid(householdId) || !uuid(operationId)) throw new TypeError('Invalid stock operation identity');
  const copy = structuredClone(payload);
  validateStockBatchPayload(copy);
  return { workflow: STOCK_BATCH_RPC, confirmed: false, request: {
    p_household_id: householdId, p_operation_id: operationId, p_payload: copy
  } };
}

export function validateStockBatchReceipt(operation, receipt) {
  const { p_operation_id: operationId, p_payload: payload } = operation.request;
  validateStockBatchPayload(payload);
  if (operation.workflow !== STOCK_BATCH_RPC || !uuid(operationId) || !object(receipt) ||
    receipt.action !== STOCK_BATCH_RPC || receipt.domainVersion !== 2 || typeof receipt.replayed !== 'boolean' ||
    !Array.isArray(receipt.records)) throw new Error('Invalid stock operation receipt');
  const records = new Map();
  const batchIds = new Set();
  const movementNumbers = new Set();
  const newBatchId = 'stock-batch:' + operationId;
  const prefix = 'stock-operation:' + operationId + ':';
  for (const record of receipt.records) {
    if (!object(record) || typeof record.id !== 'string' || !record.id.trim() || records.has(record.id)) throw new Error('Invalid receipt record');
    if (record.kind === 'stock_batch') batchIds.add(record.id);
    else if (record.kind === 'log') {
      const suffix = record.id.slice(prefix.length);
      if (!record.id.startsWith(prefix) || !/^[1-9]\d*$/.test(suffix) || !Number.isSafeInteger(Number(suffix))) throw new Error('Invalid movement identity');
      movementNumbers.add(Number(suffix));
    } else if (record.kind !== 'shopping' || !['check:auto:', 'check:rez:', 'rez:'].some(p => record.id.startsWith(p) && record.id.length > p.length)) throw new Error('Invalid stock receipt kind');
    records.set(record.id, record.kind);
  }
  const exactBatches = expected => expected.length === batchIds.size && expected.every(id => batchIds.has(id));
  if (payload.action === 'receive') {
    if (!exactBatches([newBatchId]) || movementNumbers.size !== 1) throw new Error('Wrong received batch');
  } else if (payload.action === 'move') {
    const split = payload.closed !== payload.expected.closed || payload.opened !== payload.expected.opened;
    if (!exactBatches(split ? [payload.batchId, newBatchId] : [payload.batchId]) || movementNumbers.size !== 1) throw new Error('Wrong transferred batch');
  } else if (batchIds.size === 0 || batchIds.has(newBatchId) || movementNumbers.size !== batchIds.size ||
    (payload.batchId !== null && !exactBatches([payload.batchId]))) throw new Error('Wrong consumed or opened batches');
  for (let i = 1; i <= movementNumbers.size; i++) if (!movementNumbers.has(i)) throw new Error('Missing movement');
  return records;
}
