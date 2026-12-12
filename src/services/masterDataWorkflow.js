import { requireId, requireCount } from '../domain/batchValidation.js';
import { requireCompatibleStockUnit } from '../domain/stockBatches.js';
export const MASTER_DATA_RPC = 'save_domain_master_data';
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const attachmentFields = ['photoPath', 'pdfPath'];
const fields = { product: ['name', 'unit', 'min', 'ean'], recipe: ['name', 'category', 'recipeText', 'recipeUrl', 'ingredients'] };
export function validateMasterDataPayload(payload) {
  const keys = ['domainVersion', 'kind', 'id', 'expected', 'changes'];
  if (!object(payload) || Object.keys(payload).length !== keys.length || keys.some(key => !Object.hasOwn(payload, key)) || payload.domainVersion !== 2 || !Object.hasOwn(fields, payload.kind)) throw new TypeError('Invalid master data payload');
  const { kind, id, expected, changes } = payload;
  if (id === null ? expected !== null : !object(expected) || expected.id !== requireId(id)) throw new TypeError('Invalid master data precondition');
  if (!object(changes) || !Object.keys(changes).length || Object.keys(changes).some(key => !fields[kind].includes(key) && !(kind === 'recipe' && attachmentFields.includes(key))) || (id === null && fields[kind].some(key => !Object.hasOwn(changes, key)))) throw new TypeError('Invalid master data fields');
  for (const key of attachmentFields) {
    if (!Object.hasOwn(changes, key)) continue;
    const value = changes[key];
    if (typeof value !== 'string' || (value !== '' && !new RegExp('^[0-9a-f-]{36}/recipes/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.' + (key === 'photoPath' ? '(jpg|png|webp)' : 'pdf') + '$').test(value))) throw new TypeError('Invalid recipe attachment path');
  }
  if (Object.hasOwn(changes, 'name')) requireId(changes.name);
  for (const key of ['ean', 'category', 'recipeText', 'recipeUrl']) if (Object.hasOwn(changes, key) && typeof changes[key] !== 'string') throw new TypeError('Invalid text field');
  if (Object.hasOwn(changes, 'recipeUrl') && changes.recipeUrl !== '' && !/^https?:\/\/[^\s]+$/i.test(changes.recipeUrl)) throw new TypeError('Invalid recipe link');
  if (Object.hasOwn(changes, 'min')) requireCount(changes.min);
  if (Object.hasOwn(changes, 'unit')) {
    requireCompatibleStockUnit(changes.unit, changes.unit);
    if (id !== null && changes.unit !== expected.unit) throw new RangeError('Changing counting units is unsupported');
  }
  if (Object.hasOwn(changes, 'ingredients')) {
    if (!Array.isArray(changes.ingredients)) throw new TypeError('Invalid ingredients');
    for (const item of changes.ingredients) {
      if (!object(item) || !Object.hasOwn(item, 'productId') || Object.hasOwn(item, 'stockId') || !requireCount(item.qty)) throw new TypeError('Invalid ingredient');
      requireId(item.name);
      if (item.productId !== null) requireId(item.productId);
      if (item.unit != null && typeof item.unit !== 'string') throw new TypeError('Invalid ingredient unit');
    }
  }
  return payload;
}
export function validateMasterDataAttachmentScope(payload, householdId) {
  for (const key of attachmentFields) {
    const value = payload.changes[key];
    if (value && !value.startsWith(householdId + '/recipes/')) throw new TypeError('Recipe attachment household mismatch');
  }
}
export function createMasterDataWorkflow(householdId, payload, operationId = crypto.randomUUID()) {
  if (!uuid(householdId) || !uuid(operationId)) throw new TypeError('Invalid operation identity');
  const copy = structuredClone(payload);
  validateMasterDataPayload(copy);
  validateMasterDataAttachmentScope(copy, householdId);
  return { workflow: MASTER_DATA_RPC, confirmed: false, request: { p_household_id: householdId, p_operation_id: operationId, p_payload: copy } };
}
export function validateMasterDataReceipt(operation, receipt) {
  const { p_operation_id: id, p_payload: payload } = operation.request;
  validateMasterDataPayload(payload);
  if (operation.workflow !== MASTER_DATA_RPC || !uuid(id) || !object(receipt) || receipt.action !== MASTER_DATA_RPC || receipt.domainVersion !== 2 || typeof receipt.replayed !== 'boolean' || !Array.isArray(receipt.records)) throw new Error('Invalid master data receipt');
  const target = payload.id ?? `${payload.kind}:${id}`;
  const records = new Map();
  for (const row of receipt.records) {
    if (!object(row) || typeof row.id !== 'string' || records.has(row.id) || (row.id === target ? row.kind !== payload.kind : row.kind !== 'shopping' || !['check:auto:', 'check:rez:', 'rez:'].some(prefix => row.id.startsWith(prefix) && row.id.length > prefix.length))) throw new Error('Unexpected master data receipt record');
    records.set(row.id, row.kind);
  }
  if (records.get(target) !== payload.kind) throw new Error('Incomplete master data receipt');
  return records;
}
