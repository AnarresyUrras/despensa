import { reviewedReceiptCredits } from '../domain/receipts/reviewedReceiptPurchase.js';
import { reviewedPurchaseRemaining } from '../domain/reviewedShoppingPurchase.js';
import { readPlanCompletion } from './mealPlanOperations.js';
import { rpcWithConsumptionReconciliation } from './consumptionReconciliation.js';

const actions = new Set(['complete_cooking', 'complete_normalized_cooking', 'recook_normalized_meal', 'set_normalized_cooking_slot', 'set_normalized_dated_meal_plan', 'complete_normalized_dated_meal_plan', 'clear_normalized_meal_plan_history', 'assign_normalized_recipe_stock', 'mutate_normalized_recipe', 'move_normalized_pantry_stock', 'move_normalized_stock_to_freezer', 'create_normalized_manual_stock', 'create_existing_normalized_stock', 'edit_normalized_stock', 'delete_normalized_stock', 'rename_normalized_pantry_location', 'manage_normalized_pantry_location', 'rename_pantry_location', 'register_purchase', 'register_normalized_purchase', 'mutate_normalized_catalog_offer', 'correct_normalized_purchase_packages', 'void_normalized_expense', 'adjust_normalized_closed_stock', 'adjust_normalized_freezer_portion', 'create_normalized_freezer_batch', 'clear_normalized_freezer_batch', 'edit_normalized_freezer_ingredient', 'save_normalized_kitchen_layout', 'save_normalized_kitchen_layout_with_locations', 'mutate_normalized_freezer_layout', 'transfer_normalized_freezer_portions', 'add_normalized_recipe_shortages', 'add_normalized_manual_shopping_item', 'add_promotion_to_shopping', 'set_normalized_manual_shopping_checked', 'edit_normalized_manual_shopping_item', 'set_normalized_shopping_recommendations', 'delete_normalized_manual_shopping_item', 'clear_normalized_completed_shopping_items', 'set_normalized_shopping_suggestion_visibility', 'add_normalized_restock_shopping_item', 'mutate_normalized_restock_shopping_item', 'confirm_normalized_recipe_purchase', 'register_receipt_purchase', 'register_reviewed_receipt_purchase', 'confirm_shopping_purchase', 'confirm_reviewed_shopping_purchase', 'complete_outbox_meal_plan', 'set_shopping_done', 'recook_meal', 'create_cooked_meal', 'edit_inventory_item', 'delete_inventory_item', 'create_stock', 'add_catalog_stock', 'transfer_meal_portions', 'save_kitchen_layout', 'add_restock_shopping_item']);
const normalizedWorkflows = new Set([
  'complete_normalized_cooking', 'recook_normalized_meal', 'set_normalized_cooking_slot', 'set_normalized_dated_meal_plan', 'complete_normalized_dated_meal_plan', 'clear_normalized_meal_plan_history', 'assign_normalized_recipe_stock', 'mutate_normalized_recipe', 'move_normalized_pantry_stock', 'move_normalized_stock_to_freezer', 'create_normalized_manual_stock', 'create_existing_normalized_stock', 'edit_normalized_stock', 'delete_normalized_stock', 'rename_normalized_pantry_location', 'manage_normalized_pantry_location',
  'register_normalized_purchase', 'mutate_normalized_catalog_offer', 'correct_normalized_purchase_packages', 'void_normalized_expense', 'adjust_normalized_closed_stock', 'adjust_normalized_freezer_portion', 'create_normalized_freezer_batch', 'clear_normalized_freezer_batch', 'edit_normalized_freezer_ingredient', 'save_normalized_kitchen_layout', 'save_normalized_kitchen_layout_with_locations', 'mutate_normalized_freezer_layout', 'transfer_normalized_freezer_portions', 'add_normalized_recipe_shortages', 'add_normalized_manual_shopping_item', 'add_promotion_to_shopping', 'set_normalized_manual_shopping_checked', 'edit_normalized_manual_shopping_item', 'set_normalized_shopping_recommendations', 'delete_normalized_manual_shopping_item', 'clear_normalized_completed_shopping_items', 'set_normalized_shopping_suggestion_visibility', 'add_normalized_restock_shopping_item', 'mutate_normalized_restock_shopping_item', 'confirm_normalized_recipe_purchase'
]);
export const isNormalizedInventoryWorkflow = action => normalizedWorkflows.has(action);

const kinds = new Set(['stock', 'meal', 'log', 'cook', 'purchase', 'shopping']);

export function createInventoryWorkflow(householdId, action, payload, operationId = crypto.randomUUID()) {
  if (!actions.has(action)) throw new Error('Unsupported inventory workflow');
  return {
    workflow: action,
    request: { p_household_id: householdId, p_operation_id: operationId, [action === 'register_normalized_purchase' ? 'p_purchase' : 'p_payload']: structuredClone(payload) },
    confirmed: false
  };
}

export async function confirmInventoryWorkflow(client, operation, isCurrent) {
  if (operation.confirmed) return;
  if (isNormalizedInventoryWorkflow(operation.workflow)) {
    throw new Error('Normalized inventory workflows require the durable outbox');
  }
  // A new RPC name fails closed on a pre-migration DB instead of silently ignoring the yield.
  const scaledCooking = ['complete_cooking', 'recook_meal'].includes(operation.workflow) &&
    Object.hasOwn(operation.request.p_payload, 'cookedServings');
  const destinationCooking = ['complete_cooking', 'recook_meal'].includes(operation.workflow) &&
    Object.hasOwn(operation.request.p_payload, 'freezerLayoutId');
  const compartmentCooking = ['complete_cooking', 'recook_meal'].includes(operation.workflow) &&
    Object.hasOwn(operation.request.p_payload, 'freezerBoxId');
  const createsFrozenStock = operation.workflow === 'create_stock' &&
    Boolean(operation.request.p_payload.stock?.freezerBoxId);
  const assignsFrozenStock = operation.workflow === 'edit_inventory_item' &&
    operation.request.p_payload.kind === 'stock' && Boolean(operation.request.p_payload.changes?.freezerBoxId);
  const freezingStock = createsFrozenStock || assignsFrozenStock;
  const rpc = createsFrozenStock ? 'create_freezer_stock' : compartmentCooking ? operation.workflow + '_with_compartment'
    : destinationCooking ? operation.workflow + '_with_destination'
    : scaledCooking ? operation.workflow + '_with_yield' : operation.workflow;
  const { data, error } = await rpcWithConsumptionReconciliation(client, rpc, operation.request, isCurrent);
  if (error) throw error;
  if (data?.action !== operation.workflow || typeof data.replayed !== 'boolean' ||
      !Array.isArray(data.records) || !data.records.length ||
      data.records.some(r => !r || typeof r.id !== 'string' || !r.id || (!kinds.has(r.kind) && !(freezingStock && r.kind === 'cat') && !(operation.workflow === 'complete_outbox_meal_plan' && r.kind === 'plan') && !(operation.workflow === 'register_receipt_purchase' && r.kind === 'catalog') && !(operation.workflow === 'save_kitchen_layout' && r.kind === 'kitchen_layout') && !(operation.workflow === 'rename_pantry_location' && ['cat', 'catalog'].includes(r.kind)))) ||
      new Set(data.records.map(r => r.id)).size !== data.records.length ||
      !Array.isArray(data.used) || data.used.some(x => typeof x !== 'string') ||
      !Array.isArray(data.missing) || data.missing.some(x => !x || typeof x.name !== 'string' || !Number.isFinite(x.qty) || x.qty <= 0)) {
    throw new Error('Ungültige Bestätigung der Bestandsänderung.');
  }
  if (freezingStock && data.records.filter(record => record.kind === 'cat').length !== 1) {
    throw new Error('Der Gefrierschrank als Lagerort wurde nicht bestätigt.');
  }
  if (scaledCooking && data.cookedServings !== operation.request.p_payload.cookedServings) {
    throw new Error('Gekochte Portionen wurden nicht bestätigt.');
  }
  if (destinationCooking && data.freezerLayoutId !== operation.request.p_payload.freezerLayoutId) {
    throw new Error('Der ausgewählte Gefrierschrank wurde nicht bestätigt.');
  }
  if (compartmentCooking && (!destinationCooking || data.freezerBoxId !== operation.request.p_payload.freezerBoxId)) {
    throw new Error('Das ausgewählte Fach wurde nicht bestätigt.');
  }
  validateProductConsumptionReceipt(operation, data);
  validateRestockShoppingReceipt(operation, data);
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

  if (operation.workflow === 'confirm_reviewed_shopping_purchase') {
    validateReviewedShoppingReceipt(operation, data);
  }

  if (operation.workflow === 'register_reviewed_receipt_purchase') validateReviewedReceiptPurchase(operation, data);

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

  if (operation.workflow === 'rename_pantry_location') validateLocationRenameReceipt(operation, data);

  operation.receipt = data;
  operation.confirmed = true;
}

// Only the target location and its legacy live references may be acknowledged.
export function validateLocationRenameReceipt(operation, receipt) {
  const { locationId, name } = operation.request.p_payload;
  const normalized = operation.workflow === 'rename_normalized_pantry_location';
  const kind = normalized ? 'location' : 'cat';
  if (receipt?.action !== operation.workflow || typeof receipt.replayed !== 'boolean' ||
      receipt.locationId !== locationId || receipt.name !== name || !Array.isArray(receipt.records) ||
      receipt.records.some(record => !record || typeof record.id !== 'string' || !record.id) ||
      receipt.records.filter(record => record.kind === kind && record.id === locationId).length !== 1 ||
      new Set(receipt.records.map(record => record.id)).size !== receipt.records.length ||
      (normalized ? receipt.records.length !== 1 : receipt.records.some(record =>
        !['stock', 'catalog'].includes(record.kind) && !(record.kind === kind && record.id === locationId))) ||
      !Array.isArray(receipt.used) || receipt.used.length !== 0 ||
      !Array.isArray(receipt.missing) || receipt.missing.length !== 0) {
    throw new Error('Invalid pantry location rename receipt');
  }
}

// A stock-only receipt from an older server must not acknowledge a combined write.
export function validateProductConsumptionReceipt(operation, receipt) {
  const payload = operation.request.p_payload;
  if (!payload || !Object.hasOwn(payload, 'consumptionRuleChange')) return;
  const stockId = operation.workflow === 'create_stock' ? payload.stock?.id : payload.id;
  if (receipt.consumptionRuleApplied !== true || !stockId ||
      !receipt.records.some(record => record.kind === 'stock' && record.id === stockId)) {
    throw new Error('Verbrauchsregel wurde nicht bestätigt.');
  }
}

export function validateRestockShoppingReceipt(operation, receipt) {
  if (!['add_restock_shopping_item', 'add_normalized_restock_shopping_item'].includes(operation.workflow)) return;
  const { p_payload: { stockId }, p_operation_id: operationId } = operation.request;
  const records = receipt.records;
  const shopping = records.filter(record => record.kind === 'shopping');
  if ((operation.workflow === 'add_normalized_restock_shopping_item' && typeof receipt.replayed !== 'boolean') ||
      !['added', 'existing', 'restored'].includes(receipt.status) ||
      records.length !== 1 + shopping.length || shopping.length > 1 ||
      !records.some(record => record.id === stockId && record.kind === 'stock') ||
      receipt.used?.length !== 0 || receipt.missing?.length !== 0 ||
      (receipt.status === 'added' && shopping[0]?.id !== 'restock:' + operationId) ||
      (receipt.status === 'restored' && shopping[0]?.id !== 'dismiss:auto:' + stockId)) {
    throw new Error('Invalid restock shopping receipt');
  }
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
    const stockPackageField = kind === 'stock' &&
      ['packSize', 'packUnit', 'openedRemaining', 'remainingEstimated'].includes(key);

    const before = stockPackageField
      ? original[key] ?? (key === 'remainingEstimated' ? false : null)
      : kind === 'meal' && key === 'recipeServings'
      ? original[key] ?? null
      : original[key] ?? (Array.isArray(value) ? [] : typeof value === 'number' ? 0 : '');
    if (JSON.stringify(before) !== JSON.stringify(value)) {
      changes[key] = value;
      expected[key] = before;
    }
  }
  return { kind, id: original.id, expected, changes };
}

export function validateReviewedShoppingReceipt(operation, receipt) {
  const { p_operation_id: id, p_payload: payload } = operation.request;
  const expected = new Map([
    [payload.target.stockId || 'reviewed-stock:' + id, 'stock'],
    [payload.shopping.id, 'shopping'],
    ['workflow:' + id + ':1', 'log']
  ]);
  if (payload.shopping.stockId) expected.set('check:' + payload.shopping.id, 'shopping');
  const actual = new Map(receipt.records.map(record => [record.id, record.kind]));
  if (actual.size !== expected.size || [...expected].some(([key, kind]) => actual.get(key) !== kind) ||
      receipt.used?.length !== 0 || receipt.missing?.length !== 0 ||
      receipt.addedPackages !== payload.packages || !Number.isFinite(receipt.remainingQuantity) || receipt.remainingQuantity < 0 ||
      receipt.remainingQuantity !== reviewedPurchaseRemaining(payload.shopping, payload.target, payload.packages)) throw new Error('Invalid reviewed shopping purchase receipt');
}

export function validateReviewedReceiptPurchase(operation, receipt) {
  const { p_operation_id: id, p_payload: payload } = operation.request;
  const expected = new Map([['receipt:' + id, 'purchase']]);
  const results = new Map();
  reviewedReceiptCredits(payload.items).forEach(item => {
    const { line } = item;
    expected.set(item.target.stockId || 'reviewed-stock:' + id + ':' + line, 'stock');
    expected.set('workflow:' + id + ':' + line, 'log');
    if (item.shopping) {
      expected.set(item.shopping.id, 'shopping');
      if (item.shopping.stockId) expected.set('check:' + item.shopping.id, 'shopping');
    }
    results.set(line, { addedPackages: item.packages, remainingQuantity: item.shopping
      ? reviewedPurchaseRemaining(item.shopping, item.target, item.packages) : null });
  });
  const actual = new Map(receipt.records.map(record => [record.id, record.kind]));
  if (!/^[a-f0-9]{32}$/.test(receipt.receiptFingerprint ?? '') ||
      receipt.used?.length !== 0 || receipt.missing?.length !== 0 ||
      actual.size !== expected.size || actual.size !== receipt.records.length ||
      [...expected].some(([key, kind]) => actual.get(key) !== kind) ||
      !Array.isArray(receipt.lineResults) || receipt.lineResults.length !== results.size ||
      new Set(receipt.lineResults.map(result => result?.line)).size !== results.size ||
      receipt.lineResults.some(result => !result || !results.has(result.line) ||
        result.addedPackages !== results.get(result.line).addedPackages ||
        result.remainingQuantity !== results.get(result.line).remainingQuantity)) {
    throw new Error('Invalid reviewed receipt purchase confirmation');
  }
}
