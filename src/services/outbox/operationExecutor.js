import { MASTER_DATA_RPC, validateMasterDataReceipt } from '../masterDataWorkflow.js';
import { BATCH_PURCHASE_RPC, validateBatchPurchaseReceipt } from '../batchPurchaseWorkflow.js';
import { BATCH_PLAN_RPC, validateBatchPlanReceipt } from '../batchPlanWorkflow.js';
import { COOKED_BATCH_RPC, validateCookedBatchReceipt } from '../cookedBatchWorkflow.js';
import { STOCK_BATCH_RPC, validateStockBatchReceipt } from '../stockBatchWorkflow.js';
import { BATCH_COOKING_RPC, validateBatchCookingReceipt } from '../batchCookingWorkflow.js';

import {
  uploadOutboxAttachments
} from './durableAttachments.js';

import {
  createInventoryOutboxDraft,
  outboxScopeKey,
  cloneOperationPayload,
  OPERATION_TYPES
} from './operationContract.js';

import {
  confirmInventoryAdjustment
} from '../inventoryOperations.js';

import {
  confirmInventoryWorkflow
} from '../inventoryWorkflows.js';

import {
  readExpectedRows
} from '../cloudPagination.js';

const inventoryKinds = new Set([
  'stock',
  'meal',
  'log',
  'cook',
  'purchase',
  'shopping'
]);

function assertActive(context, record, status) {
  if (
    typeof context.isCurrent !== 'function' ||
    !context.isCurrent()
  ) {
    throw new Error('Outbox scope is no longer active');
  }

  const scopeKey = outboxScopeKey(context.scope);

  if (
    record.scopeKey !== scopeKey ||
    outboxScopeKey(record) !== scopeKey
  ) {
    throw new Error('Outbox scope mismatch');
  }

  if (record.status !== status) {
    throw new Error('Unexpected outbox operation status');
  }
}

function restoreOperation(record) {
  const operation = {
    confirmed: false,
    request: cloneOperationPayload(record.payload.request)
  };

  if (
    record.type === OPERATION_TYPES.INVENTORY_WORKFLOW ||
    record.type === OPERATION_TYPES.HOUSEHOLD_MUTATION
  ) {
    operation.workflow = record.payload.rpc;
  }

  const validated = createInventoryOutboxDraft(
    record,
    operation,
    record.createdAt
  );

  if (
    validated.operationId !== record.operationId ||
    validated.schemaVersion !== record.schemaVersion ||
    validated.type !== record.type ||
    validated.payload.rpc !== record.payload.rpc
  ) {
    throw new Error('Invalid persisted operation');
  }

  return operation;
}

function adjustmentRecords(operation) {
  const request = operation.request;

  const kind =
    ['closed', 'opened'].includes(request.p_quantity)
      ? 'stock'
      : 'meal';

  return new Map([
    [request.p_item_id, kind],
    ['op:' + request.p_operation_id, 'log']
  ]);
}

function mutationRecords(operation) {
  return new Map(
    operation.request.p_payload.changes.map(
      change => [change.id, change.kind]
    )
  );
}

function recordsToArray(records) {
  return [...records].map(
    ([id, kind]) => ({ id, kind })
  );
}

function validateRecords(receipt) {
  if (
    !Array.isArray(receipt?.records) ||
    receipt.records.length === 0 ||
    receipt.records.some(record =>
      !record ||
      typeof record.id !== 'string' ||
      !record.id ||
      typeof record.kind !== 'string'
    )
  ) {
    throw new Error('Invalid operation receipt');
  }

  const records = new Map(
    receipt.records.map(
      record => [record.id, record.kind]
    )
  );

  if (records.size !== receipt.records.length) {
    throw new Error('Duplicate receipt records');
  }

  return records;
}

function requireExactRecords(actual, expected) {
  if (
    actual.size !== expected.size ||
    [...expected].some(
      ([id, kind]) => actual.get(id) !== kind
    )
  ) {
    throw new Error('Receipt records do not match request');
  }
}

function expectedReceiptRecords(record, operation, receipt) {
  if (operation.workflow === BATCH_COOKING_RPC) return validateBatchCookingReceipt(operation, receipt);
  if (operation.workflow === STOCK_BATCH_RPC) return validateStockBatchReceipt(operation, receipt);
  if (operation.workflow === COOKED_BATCH_RPC) return validateCookedBatchReceipt(operation, receipt);
  if (operation.workflow === BATCH_PLAN_RPC) return validateBatchPlanReceipt(operation, receipt);
  if (operation.workflow === BATCH_PURCHASE_RPC) return validateBatchPurchaseReceipt(operation, receipt);
  if (operation.workflow === MASTER_DATA_RPC) return validateMasterDataReceipt(operation, receipt);

  if (
    receipt?.action !== record.payload.rpc
  ) {
    throw new Error('Receipt action mismatch');
  }

  const actual = validateRecords(receipt);

  if (record.type === OPERATION_TYPES.INVENTORY_ADJUSTMENT) {
    requireExactRecords(
      actual,
      adjustmentRecords(operation)
    );

    return actual;
  }

  if (typeof receipt.replayed !== 'boolean') {
    throw new Error('Invalid replay indicator');
  }

  if (record.type === OPERATION_TYPES.HOUSEHOLD_MUTATION) {
    requireExactRecords(
      actual,
      mutationRecords(operation)
    );

    return actual;
  }

  if (
    [...actual.values()].some(
      kind => !inventoryKinds.has(kind) && !(operation.workflow === 'complete_outbox_meal_plan' && kind === 'plan')
    )
  ) {
    throw new Error('Invalid inventory receipt kind');
  }

  if (operation.workflow === 'confirm_shopping_purchase') {
    const request = operation.request;
    const stockId = request.p_payload.stockId;
    const operationId = request.p_operation_id;

    const expected = new Map([
      [stockId, 'stock'],
      ['bought:' + operationId, 'shopping'],
      ['workflow:' + operationId + ':1', 'log']
    ]);

    const checkId = 'check:auto:' + stockId;

    if (actual.has(checkId)) {
      expected.set(checkId, 'shopping');
    }

    requireExactRecords(actual, expected);
  }

  return actual;
}

// This adapter does not own worker locks or persist transitions.
// Its caller must durably enter processing before invoking it.
export async function submitOutboxOperation(context, record) {
  assertActive(context, record, 'processing');

  const operation = restoreOperation(record);
  const client = context.client;

  // The runtime must support authoritative v2 reads before dispatching v2 writes.
  if ([BATCH_COOKING_RPC, STOCK_BATCH_RPC, COOKED_BATCH_RPC, BATCH_PLAN_RPC, BATCH_PURCHASE_RPC, MASTER_DATA_RPC].includes(operation.workflow) && context.domainV2Ready !== true) {
    throw new Error('Domain version 2 is not ready');
  }

  // Processing has already been durably persisted.
  // Complete all required uploads before the mutation RPC.
  await uploadOutboxAttachments(context, record);

  assertActive(context, record, 'processing');

  let receipt;

  switch (record.type) {
    case OPERATION_TYPES.INVENTORY_ADJUSTMENT:
      await confirmInventoryAdjustment(client, operation);

      // The existing adjustment service validates the RPC receipt.
      // Only record identities are needed for later reconciliation.
      receipt = {
        action: record.payload.rpc,
        records: recordsToArray(
          adjustmentRecords(operation)
        )
      };

      break;

    case OPERATION_TYPES.INVENTORY_WORKFLOW:
      if ([BATCH_COOKING_RPC, STOCK_BATCH_RPC, COOKED_BATCH_RPC, BATCH_PLAN_RPC, BATCH_PURCHASE_RPC, MASTER_DATA_RPC].includes(operation.workflow)) {
        const { data, error, status } = await client.rpc(operation.workflow, operation.request);
        if (error) throw { code: error.code, status: error.status ?? status };
        receipt = data;
      } else {
        await confirmInventoryWorkflow(client, operation);
        receipt = operation.receipt;
      }
      break;

    case OPERATION_TYPES.HOUSEHOLD_MUTATION: {
      const { data, error, status } = await client.rpc(
        record.payload.rpc,
        operation.request
      );

      if (error) {
        throw {
          code: error.code,
          status: error.status ?? status
        };
      }

      receipt = data;
      break;
    }

    default:
      throw new Error('Unsupported outbox operation');
  }

  expectedReceiptRecords(record, operation, receipt);

  // The receipt belongs to the original durable scope even
  // if the active UI changed while the RPC was in flight.
  // The worker must persist it without updating a new session.
  return cloneOperationPayload(receipt);
}

export async function reconcileOutboxOperation(context, record) {
  assertActive(context, record, 'confirmed');

  const operation = restoreOperation(record);

  const expected = expectedReceiptRecords(
    record,
    operation,
    record.receipt
  );

  const snapshot = await readExpectedRows(
    context.client,
    record.householdId,
    expected,
    { domainVersion: [BATCH_COOKING_RPC, STOCK_BATCH_RPC, COOKED_BATCH_RPC, BATCH_PLAN_RPC, BATCH_PURCHASE_RPC, MASTER_DATA_RPC].includes(operation.workflow) ? 2 : 1 }
  );

  assertActive(context, record, 'confirmed');

  return snapshot;
}
