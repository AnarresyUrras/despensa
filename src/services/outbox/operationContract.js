import { MASTER_DATA_RPC, validateMasterDataPayload, validateMasterDataAttachmentScope } from '../masterDataWorkflow.js';
import { BATCH_PURCHASE_RPC, validateBatchPurchasePayload } from '../batchPurchaseWorkflow.js';
import { BATCH_PLAN_RPC, validateBatchPlanPayload } from '../batchPlanWorkflow.js';
import { COOKED_BATCH_RPC, validateCookedBatchPayload } from '../cookedBatchWorkflow.js';
import { STOCK_BATCH_RPC, validateStockBatchPayload } from '../stockBatchWorkflow.js';
import { BATCH_COOKING_RPC, validateBatchCookingPayload } from '../batchCookingWorkflow.js';

export const OUTBOX_SCHEMA_VERSION = 1;

export const OPERATION_TYPES = Object.freeze({
  INVENTORY_ADJUSTMENT: 'inventory_adjustment',
  INVENTORY_WORKFLOW: 'inventory_workflow',
  HOUSEHOLD_MUTATION: 'household_mutation'
});

const workflowActions = new Set([
  'complete_cooking',
  BATCH_COOKING_RPC,
  STOCK_BATCH_RPC,
  COOKED_BATCH_RPC,
  BATCH_PLAN_RPC,
  BATCH_PURCHASE_RPC,
  MASTER_DATA_RPC,
  'register_purchase',
  'confirm_shopping_purchase', 'complete_outbox_meal_plan',
  'set_shopping_done',
  'recook_meal',
  'create_cooked_meal',
  'edit_inventory_item',
  'delete_inventory_item',
  'create_stock',
  'add_catalog_stock'
]);

const quantities = new Set([
  'closed',
  'opened',
  'M',
  'S'
]);

function requireUuid(value, field) {
  if (
    typeof value !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)
  ) {
    throw new TypeError('Invalid ' + field);
  }

  return value;
}

function requireNonEmptyString(value, field) {
  if (
    typeof value !== 'string' ||
    !value.trim()
  ) {
    throw new TypeError('Invalid ' + field);
  }

  return value;
}

function requireTimestamp(value) {
  if (
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    throw new TypeError('Invalid timestamp');
  }

  return value;
}

export function createOutboxScope(projectUrl, userId, householdId) {
  let url;

  try {
    url = new URL(projectUrl);
  } catch {
    throw new TypeError('Invalid project URL');
  }

  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  ) {
    throw new TypeError('Invalid project URL');
  }

  return Object.freeze({
    projectScope: url.origin,
    userId: requireUuid(userId, 'userId'),
    householdId: requireUuid(householdId, 'householdId')
  });
}

export function outboxScopeKey(scope) {
  const validated = createOutboxScope(
    scope?.projectScope,
    scope?.userId,
    scope?.householdId
  );

  return JSON.stringify([
    validated.projectScope,
    validated.userId,
    validated.householdId
  ]);
}

export function cloneOperationPayload(value, ancestors = new Set()) {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  ) {
    return value;
  }

  if (
    typeof value === 'number' &&
    Number.isFinite(value)
  ) {
    return value === 0 ? 0 : value;
  }

  if (
    typeof value !== 'object' ||
    ancestors.has(value)
  ) {
    throw new TypeError('Payload must contain JSON values');
  }

  ancestors.add(value);

  try {
    if (Array.isArray(value)) {
      const descriptors = Object.getOwnPropertyDescriptors(value);
      const keys = Reflect.ownKeys(descriptors);

      if (keys.length !== value.length + 1) {
        throw new TypeError('Invalid payload array');
      }

      const result = [];

      for (let i = 0; i < value.length; i++) {
        const descriptor = descriptors[String(i)];

        if (!descriptor || !Object.hasOwn(descriptor, 'value')) {
          throw new TypeError('Invalid payload array');
        }

        result.push(
          cloneOperationPayload(descriptor.value, ancestors)
        );
      }

      return result;
    }

    const prototype = Object.getPrototypeOf(value);

    if (
      prototype !== Object.prototype &&
      prototype !== null
    ) {
      throw new TypeError('Payload must contain plain objects');
    }

    const descriptors = Object.getOwnPropertyDescriptors(value);

    return Object.fromEntries(
      Reflect.ownKeys(descriptors).map(key => {
        const descriptor = descriptors[key];

        if (
          typeof key !== 'string' ||
          !descriptor.enumerable ||
          !Object.hasOwn(descriptor, 'value')
        ) {
          throw new TypeError('Invalid payload property');
        }

        return [
          key,
          cloneOperationPayload(descriptor.value, ancestors)
        ];
      })
    );
  } finally {
    ancestors.delete(value);
  }
}

function requireObject(value, field) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    throw new TypeError('Invalid ' + field);
  }

  return value;
}

function requireExactKeys(value, expected) {
  const actual = Object.keys(value);

  if (
    actual.length !== expected.length ||
    expected.some(key => !Object.hasOwn(value, key))
  ) {
    throw new TypeError('Invalid operation request fields');
  }
}

function freezePayload(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) {
      freezePayload(child);
    }

    Object.freeze(value);
  }

  return value;
}

const mutationKinds = new Set([
  'cat',
  'catalog',
  'shopping',
  'purchase',
  'plan',
  'cook',
  'meal'
]);

function validateHouseholdChanges(payload) {
  requireObject(payload, 'mutation payload');
  requireExactKeys(payload, ['changes']);

  const changes = payload.changes;

  if (
    !Array.isArray(changes) ||
    changes.length === 0 ||
    changes.length > 500
  ) {
    throw new TypeError('Invalid mutation batch size');
  }

  const ids = new Set();

  for (const change of changes) {
    requireObject(change, 'mutation change');

    requireExactKeys(change, [
      'id',
      'kind',
      'expected',
      'next'
    ]);

    requireNonEmptyString(change.id, 'record ID');

    if (!mutationKinds.has(change.kind)) {
      throw new TypeError('Unsupported mutation kind');
    }

    if (ids.has(change.id)) {
      throw new TypeError('Duplicate mutation record');
    }

    ids.add(change.id);

    for (const state of [change.expected, change.next]) {
      if (state !== null) {
        requireObject(state, 'mutation state');

        if (state.id !== change.id) {
          throw new TypeError('Mutation record identity mismatch');
        }
      }
    }

    if (change.expected === null && change.next === null) {
      throw new TypeError('Empty mutation change');
    }

    if (change.kind === 'meal') {
      if (
        change.expected !== null ||
        change.next === null ||
        change.next.portions !== 0 ||
        change.next.small !== 0
      ) {
        throw new TypeError('Inventory workflow required');
      }
    }
  }
}

// A draft is not yet a durably accepted operation.
// The repository assigns its sequence and lifecycle state.
export function createInventoryOutboxDraft(
  scope,
  operation,
  now = Date.now()
) {
  const validatedScope = createOutboxScope(
    scope?.projectScope,
    scope?.userId,
    scope?.householdId
  );

  if (
    !operation ||
    operation.confirmed !== false
  ) {
    throw new TypeError('Expected an unconfirmed operation');
  }

  const request = requireObject(
    cloneOperationPayload(operation.request),
    'request'
  );

  if (request.p_household_id !== validatedScope.householdId) {
    throw new TypeError('Operation household mismatch');
  }

  const operationId = requireUuid(
    request.p_operation_id,
    'operationId'
  );

  let type;
  let rpc;

  if (operation.workflow !== undefined) {
    if (
      operation.workflow !== 'apply_household_mutation' &&
      !workflowActions.has(operation.workflow)
    ) {
      throw new TypeError('Unsupported inventory workflow');
    }

    requireExactKeys(request, [
      'p_household_id',
      'p_operation_id',
      'p_payload'
    ]);

    requireObject(request.p_payload, 'workflow payload');

    if (operation.workflow === 'apply_household_mutation') {
      validateHouseholdChanges(request.p_payload);
      type = OPERATION_TYPES.HOUSEHOLD_MUTATION;
    } else {
      if (operation.workflow === BATCH_COOKING_RPC) validateBatchCookingPayload(request.p_payload);
      if (operation.workflow === STOCK_BATCH_RPC) validateStockBatchPayload(request.p_payload);
      if (operation.workflow === COOKED_BATCH_RPC) validateCookedBatchPayload(request.p_payload);
      if (operation.workflow === BATCH_PLAN_RPC) validateBatchPlanPayload(request.p_payload);
      if (operation.workflow === BATCH_PURCHASE_RPC) validateBatchPurchasePayload(request.p_payload);
      if (operation.workflow === MASTER_DATA_RPC) {
        validateMasterDataPayload(request.p_payload);
        validateMasterDataAttachmentScope(request.p_payload, validatedScope.householdId);
      }
      type = OPERATION_TYPES.INVENTORY_WORKFLOW;
    }

    rpc = operation.workflow;
  } else {
    requireExactKeys(request, [
      'p_household_id',
      'p_operation_id',
      'p_item_id',
      'p_quantity',
      'p_delta'
    ]);

    requireNonEmptyString(request.p_item_id, 'itemId');

    if (!quantities.has(request.p_quantity)) {
      throw new TypeError('Invalid inventory quantity');
    }

    if (
      !Number.isInteger(request.p_delta) ||
      request.p_delta === 0 ||
      request.p_delta < -2147483648 ||
      request.p_delta > 2147483647
    ) {
      throw new TypeError('Invalid inventory delta');
    }

    type = OPERATION_TYPES.INVENTORY_ADJUSTMENT;
    rpc = 'adjust_inventory_quantity';
  }

  return freezePayload({
    schemaVersion: OUTBOX_SCHEMA_VERSION,
    operationId,
    ...validatedScope,
    type,
    payload: {
      rpc,
      request
    },
    createdAt: requireTimestamp(now)
  });
}


export function createHouseholdMutationOutboxDraft(
  scope,
  changes,
  operationId = crypto.randomUUID(),
  now = Date.now()
) {
  return createInventoryOutboxDraft(
    scope,
    {
      confirmed: false,
      workflow: 'apply_household_mutation',
      request: {
        p_household_id: scope.householdId,
        p_operation_id: operationId,
        p_payload: { changes }
      }
    },
    now
  );
}
