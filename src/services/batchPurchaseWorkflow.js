import { optionalDate, requireCount, requireId } from '../domain/batchValidation.js';
import { requireCompatibleStockUnit } from '../domain/stockBatches.js';
export const BATCH_PURCHASE_RPC = 'register_batch_purchase';
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const keys = ['domainVersion', 'productId', 'quantity', 'unit', 'expiry', 'location', 'notes', 'shop', 'totalCents', 'requirementQuantity'];
export function validateBatchPurchasePayload(payload) {
  if (!object(payload) || payload.domainVersion !== 2 || Object.keys(payload).length !== keys.length || keys.some(key => !Object.hasOwn(payload, key))) throw new TypeError('Invalid purchase payload');
  requireId(payload.productId);
  requireId(payload.shop);
  requireCompatibleStockUnit(payload.unit, payload.unit);
  optionalDate(payload.expiry);
  if (!requireCount(payload.quantity) || !requireCount(payload.totalCents)) throw new RangeError('Empty quantity or price');
  if (payload.requirementQuantity !== null && !requireCount(payload.requirementQuantity)) throw new RangeError('Invalid expected requirement');
  if (payload.location !== null) requireId(payload.location);
  if (typeof payload.notes !== 'string') throw new TypeError('Invalid notes');
  return payload;
}
export function createBatchPurchaseWorkflow(householdId, payload, operationId = crypto.randomUUID()) {
  if (!uuid(householdId) || !uuid(operationId)) throw new TypeError('Invalid purchase identity');
  const copy = structuredClone(payload);
  validateBatchPurchasePayload(copy);
  return { workflow: BATCH_PURCHASE_RPC, confirmed: false, request: { p_household_id: householdId, p_operation_id: operationId, p_payload: copy } };
}
export function validateBatchPurchaseReceipt(operation, receipt) {
  const { p_operation_id: id, p_payload: payload } = operation.request;
  validateBatchPurchasePayload(payload);
  if (operation.workflow !== BATCH_PURCHASE_RPC || !uuid(id) || !object(receipt) || receipt.action !== BATCH_PURCHASE_RPC || receipt.domainVersion !== 2 || typeof receipt.replayed !== 'boolean' || !Array.isArray(receipt.records)) throw new Error('Invalid purchase receipt');
  const required = new Map([['stock-batch:' + id, 'stock_batch'], ['stock-operation:' + id + ':1', 'log'], ['purchase:' + id, 'purchase']]);
  if (payload.requirementQuantity !== null) required.set('bought:' + id, 'shopping');
  const records = new Map();
  for (const record of receipt.records) {
    if (!object(record) || typeof record.id !== 'string' || records.has(record.id) ||
      (required.has(record.id) ? required.get(record.id) !== record.kind : record.kind !== 'shopping' || !['check:auto:', 'check:rez:', 'rez:'].some(prefix => record.id.startsWith(prefix) && record.id.length > prefix.length))) throw new Error('Unexpected purchase receipt record');
    records.set(record.id, record.kind);
  }
  if ([...required].some(([key, kind]) => records.get(key) !== kind)) throw new Error('Incomplete purchase receipt');
  return records;
}
