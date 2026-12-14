import { readPlanCompletion } from './mealPlanOperations.js';

const actions = new Set(['complete_cooking', 'register_purchase', 'register_receipt_purchase', 'confirm_shopping_purchase', 'complete_outbox_meal_plan', 'set_shopping_done', 'recook_meal', 'create_cooked_meal', 'edit_inventory_item', 'delete_inventory_item', 'create_stock', 'add_catalog_stock', 'transfer_meal_portions', 'save_kitchen_layout']);
const kinds = new Set(['stock', 'meal', 'log', 'cook', 'purchase', 'shopping']);

export function createInventoryWorkflow(householdId, action, payload, operationId = crypto.randomUUID()) {
  if (!actions.has(action)) throw new Error('Unsupported inventory workflow');
  return {
    workflow: action,
    request: { p_household_id: householdId, p_operation_id: operationId, p_payload: structuredClone(payload) },
    confirmed: false
  };
}

export async function confirmInventoryWorkflow(client, operation) {
  if (operation.confirmed) return;
  const { data, error } = await client.rpc(operation.workflow, operation.request);
  if (error) throw error;
  if (data?.action !== operation.workflow || typeof data.replayed !== 'boolean' ||
      !Array.isArray(data.records) || !data.records.length ||
      data.records.some(r => !r || typeof r.id !== 'string' || !r.id || (!kinds.has(r.kind) && !(operation.workflow === 'complete_outbox_meal_plan' && r.kind === 'plan') && !(operation.workflow === 'register_receipt_purchase' && r.kind === 'catalog') && !(operation.workflow === 'save_kitchen_layout' && r.kind === 'kitchen_layout'))) ||
      new Set(data.records.map(r => r.id)).size !== data.records.length ||
      !Array.isArray(data.used) || data.used.some(x => typeof x !== 'string') ||
      !Array.isArray(data.missing) || data.missing.some(x => !x || typeof x.name !== 'string' || !Number.isFinite(x.qty) || x.qty <= 0)) {
    throw new Error('Ungültige Bestätigung der Bestandsänderung.');
  }
  if (operation.workflow === 'complete_outbox_meal_plan') {
    const { planId, expected } = operation.request.p_payload;

    const statuses = [
      'completed',
      'already_completed',
      'missing',
      'not_due',
      'superseded'
    ];

    if (
      !statuses.includes(data.status) ||
      !(data.meal_id === null || data.meal_id === expected?.mealId) ||
      !(data.movement_id === null || (
        typeof data.movement_id === 'string' &&
        data.movement_id.startsWith('plan-op:')
      )) ||
      !(data.shortfall === null || (
        Number.isSafeInteger(data.shortfall) &&
        data.shortfall >= 0
      ))
    ) {
      throw new Error('Invalid meal plan receipt');
    }

    const expectedRecords = new Map([
      [planId, 'plan']
    ]);

    if (data.meal_id !== null) {
      expectedRecords.set(data.meal_id, 'meal');
    }

    if (data.movement_id !== null) {
      expectedRecords.set(data.movement_id, 'log');
    }

    const actualRecords = new Map(
      data.records.map(record => [
        record.id,
        record.kind
      ])
    );

    if (
      actualRecords.size !== expectedRecords.size ||
      [...expectedRecords].some(
        ([id, kind]) => actualRecords.get(id) !== kind
      )
    ) {
      throw new Error('Invalid meal plan receipt records');
    }
  }

  if (operation.workflow === 'confirm_shopping_purchase') {
    const { p_operation_id, p_payload } = operation.request;

    const expected = new Map([
      [p_payload.stockId, 'stock'],
      ['bought:' + p_operation_id, 'shopping'],
      ['workflow:' + p_operation_id + ':1', 'log']
    ]);

    const actual = new Map(
      data.records.map(record => [record.id, record.kind])
    );

    const checkId = 'check:auto:' + p_payload.stockId;

    if (
      [...expected].some(([id, kind]) => actual.get(id) !== kind) ||
      [...actual].some(([id, kind]) =>
        !expected.has(id) &&
        !(id === checkId && kind === 'shopping')
      )
    ) {
      throw new Error('Invalid shopping purchase receipt.');
    }
  }

  if (operation.workflow === 'register_receipt_purchase') {
    const purchaseId = 'receipt:' + operation.request.p_operation_id;
    if (!/^[a-f0-9]{32}$/.test(data.receiptFingerprint ?? '') ||
        data.used.length || data.missing.length ||
        data.records.filter(record => record.kind === 'purchase').length !== 1 ||
        !data.records.some(record => record.id === purchaseId && record.kind === 'purchase') ||
        data.records.some(record => !['stock', 'catalog', 'purchase', 'log'].includes(record.kind))) {
      throw new Error('Invalid receipt purchase confirmation');
    }
  }

  if (operation.workflow === 'transfer_meal_portions') {
    if (data.records.length !== 1 || data.records[0].kind !== 'meal' ||
        data.records[0].id !== operation.request.p_payload.id ||
        data.used.length || data.missing.length) {
      throw new Error('Invalid portion transfer receipt');
    }
  }

  if (operation.workflow === 'save_kitchen_layout') {
    if (data.records.length !== 1 || data.records[0].kind !== 'kitchen_layout' ||
        data.records[0].id !== 'kitchen-layout:household' || data.used.length || data.missing.length) {
      throw new Error('Invalid kitchen layout receipt');
    }
  }

  operation.receipt = data;
  operation.confirmed = true;
}

export function workflowRecords(operation) {
  return new Map(operation.receipt.records.map(r => [r.id, r.kind]));
}

export function readInventoryWorkflow(client, operation) {
  return readPlanCompletion(client, operation.request.p_household_id, workflowRecords(operation));
}

// Compare the values the user saw when opening the form, not a later cache snapshot.
export function inventoryEditPayload(kind, original, values = {}) {
  const quantityKeys = kind === 'stock' ? ['closed', 'opened'] : ['portions', 'small'];
  const expected = Object.fromEntries(quantityKeys.map(key => [key, original[key] ?? 0]));
  const changes = {};
  for (const [key, value] of Object.entries(values)) {
    const before = kind === 'meal' && key === 'recipeServings'
      ? original[key] ?? null
      : original[key] ?? (Array.isArray(value) ? [] : typeof value === 'number' ? 0 : '');
    if (JSON.stringify(before) !== JSON.stringify(value)) {
      changes[key] = value;
      expected[key] = before;
    }
  }
  return { kind, id: original.id, expected, changes };
}
