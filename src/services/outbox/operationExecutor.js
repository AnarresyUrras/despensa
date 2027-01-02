import { sanitizeRecipeConflict } from './recipeConflict.js';
import { sanitizeManualStockConflict } from './manualStockConflict.js';
import { pantryTransferReceiptRecords } from '../../domain/pantryStockTransfer.js';
import { normalizedRestockPurchaseRemaining } from '../../domain/normalizedRestockShopping.js';
import { rpcWithConsumptionReconciliation } from '../consumptionReconciliation.js';
import { membershipMutationClient } from './membershipMutationClient.js';
import { verifyFreezerBatchReceipt } from '../../features/freezer/freezerBatchReceipt.js';
import { layoutMutationReceiptRecords } from '../../features/freezer/layoutMutationReceipt.js';
import { promotionShoppingId } from '../../domain/promotionShopping.js';
import { manualShoppingId } from '../../domain/normalizedManualShopping.js';
import { isNormalizedLocationId } from '../../domain/normalizedManualStock.js';
import { normalizedRecipePurchaseRemaining } from '../../domain/normalizedRecipePurchase.js';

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
  confirmInventoryWorkflow,
  isNormalizedInventoryWorkflow,
  validateProductConsumptionReceipt,
  validateLocationRenameReceipt,
  validateRestockShoppingReceipt,
  validateReviewedShoppingReceipt,
  validateReviewedReceiptPurchase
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
  if (operation.workflow === 'register_normalized_purchase') {
    const actual = validateRecords(receipt);
    const request = operation.request.p_purchase;
    if (receipt.purchase?.id !== request.id || !Array.isArray(receipt.stockIds) ||
        receipt.stockIds.length !== request.lines.length) {
      throw new Error('Invalid normalized purchase receipt');
    }
    const expected = new Map([[request.id, 'purchase']]);
    if (request.retailerId) expected.set(request.retailerId, 'retailer');
    request.lines.forEach((line, index) => {
      const stockId = receipt.stockIds[index];
      if (line.productId == null) {
        if (stockId !== null) throw new Error('Unexpected expense stock');
        return;
      }
      if (typeof stockId !== 'string' || !stockId) throw new Error('Missing purchase stock');
      expected.set(stockId, 'stock');
      expected.set(line.productId, 'product');
      expected.set('receipt:' + operation.request.p_operation_id + ':' + (index + 1), 'log');
    });
    requireExactRecords(actual, expected);
    return actual;
  }
  if (
    receipt?.action !== record.payload.rpc
  ) {
    throw new Error('Receipt action mismatch');
  }

  const actual = validateRecords(receipt);
  if (operation.workflow === 'mutate_normalized_catalog_offer') {
    const { id, product, expectedRecipes = [] } = operation.request.p_payload;
    if (typeof receipt.replayed !== 'boolean' || receipt.productId !== id ||
        receipt.deleted !== (product === null)) throw new Error('Invalid normalized catalog receipt');
    requireExactRecords(actual, new Map([[id, 'product'], ...expectedRecipes.map(row => [row.id, 'meal'])]));
    return actual;
  }
  if (operation.workflow === 'correct_normalized_purchase_packages') {
    const { productId, purchases } = operation.request.p_payload;
    if (typeof receipt.replayed !== 'boolean' || receipt.productId !== productId) throw new Error('Invalid historical package correction receipt');
    requireExactRecords(actual, new Map(purchases.map(entry => [entry.expected.id, 'purchase'])));
    return actual;
  }
  if (operation.workflow === 'void_normalized_expense') {
    const { p_payload: { id, stockAdjustments }, p_operation_id } = operation.request;
    if (typeof receipt.replayed !== 'boolean' || receipt.purchaseId !== id ||
        typeof receipt.voidedAt !== 'string' || !Number.isFinite(Date.parse(receipt.voidedAt))) {
      throw new Error('Invalid expense void receipt');
    }
    const records = new Map([[id, 'purchase']]);
    stockAdjustments.forEach(({ expected }, index) => {
      records.set(expected.id, 'stock');
      records.set('expense-void:' + p_operation_id + ':' + (index + 1), 'log');
    });
    requireExactRecords(actual, records);
    return actual;
  }
  if (['create_normalized_freezer_batch','clear_normalized_freezer_batch','edit_normalized_freezer_ingredient'].includes(operation.workflow)) {
    return verifyFreezerBatchReceipt(operation.workflow, operation.request, receipt, actual);
  }
  if (['save_normalized_kitchen_layout', 'save_normalized_kitchen_layout_with_locations', 'mutate_normalized_freezer_layout'].includes(operation.workflow)) {
    requireExactRecords(actual, layoutMutationReceiptRecords(operation.workflow, operation.request.p_payload, receipt));
    return actual;
  }
  if (['rename_normalized_pantry_location', 'rename_pantry_location'].includes(operation.workflow)) {
    validateLocationRenameReceipt(operation, receipt);
    return actual;
  }
  if (operation.workflow === 'manage_normalized_pantry_location') {
    const { p_payload: payload, p_operation_id: op } = operation.request;
    const locationId = payload.mode === 'create' ? 'loc-' + op : payload.locationId;
    if (typeof receipt.replayed !== 'boolean' || receipt.mode !== payload.mode ||
        receipt.locationId !== locationId) throw new Error('Invalid pantry location mutation receipt');
    requireExactRecords(actual, new Map([[locationId, 'location']]));
    return actual;
  }
  if (operation.workflow === 'delete_normalized_stock') {
    const { p_payload: { stockId, expected: before }, p_operation_id: op } = operation.request;
    const quantity = before.closed + before.opened;
    if (typeof receipt.replayed !== 'boolean' || receipt.stockId !== stockId ||
        receipt.quantity !== quantity) throw new Error('Invalid normalized stock deletion receipt');
    const expected = new Map([[stockId, 'stock']]);
    if (quantity > 0) expected.set('op:' + op, 'log');
    requireExactRecords(actual, expected);
    return actual;
  }
  if (operation.workflow === 'edit_normalized_stock') {
    const { p_payload: { stockId, mode, expected: before, changes }, p_operation_id: op } = operation.request;
    const opened = mode === 'consumeOpened' ? before.opened - 1 : changes.opened;
    const closed = mode === 'consumeOpened' ? before.closed : changes.closed;
    if (typeof receipt.replayed !== 'boolean' || receipt.stockId !== stockId ||
        receipt.closed !== closed || receipt.opened !== opened) throw new Error('Invalid normalized stock edit receipt');
    const expected = new Map([[stockId, 'stock']]);
    if (mode === 'edit' && changes.name !== before.name) expected.set(before.productId, 'product');
    if (closed + opened !== before.closed + before.opened) expected.set('op:' + op, 'log');
    requireExactRecords(actual, expected);
    return actual;
  }

  if (operation.workflow === 'create_existing_normalized_stock') {
    const { p_payload: payload, p_operation_id: op } = operation.request;
    const stockId = 'stock-' + op;
    if (typeof receipt.replayed !== 'boolean' || receipt.stockId !== stockId ||
        receipt.productId !== payload.productId || receipt.locationId !== payload.locationId) {
      throw new Error('Invalid existing product placement receipt');
    }
    requireExactRecords(actual, new Map([[stockId, 'stock'], ['op:' + op, 'log']]));
    return actual;
  }

  if (operation.workflow === 'create_normalized_manual_stock') {
    const { p_payload: payload, p_operation_id: op } = operation.request;
    const stockId = 'stock-' + op;
    const productId = 'product-' + op;
    if (typeof receipt.replayed !== 'boolean' || receipt.stockId !== stockId ||
        receipt.productId !== productId || receipt.freezerBoxId !== payload.freezerBoxId ||
        !isNormalizedLocationId(receipt.locationId) ||
        (payload.locationId !== null && receipt.locationId !== payload.locationId)) {
      throw new Error('Invalid normalized manual stock receipt');
    }
    const expected = new Map([[stockId, 'stock'], [productId, 'product']]);
    if (payload.freezerBoxId !== null) expected.set(receipt.locationId, 'location');
    if (payload.closed + payload.opened > 0) expected.set('op:' + op, 'log');
    requireExactRecords(actual, expected);
    return actual;
  }

  if (operation.workflow === 'move_normalized_pantry_stock') {
    const { p_payload: payload, p_operation_id: op } = operation.request;
    const { destinationStockId, sourceDeleted, records } = pantryTransferReceiptRecords(payload, op);
    if (typeof receipt.replayed !== 'boolean' || receipt.stockId !== payload.stockId ||
        receipt.destinationStockId !== destinationStockId || receipt.sourceDeleted !== sourceDeleted ||
        receipt.locationId !== payload.locationId || receipt.closed !== payload.closed || receipt.opened !== payload.opened ||
        receipt.openedRemaining !== payload.openedRemaining) throw new Error('Invalid pantry stock transfer receipt');
    requireExactRecords(actual, records);
    return actual;
  }
  if (operation.workflow === 'move_normalized_stock_to_freezer') {
    const { p_payload: { stockId, freezerLayoutId, freezerBoxId } } = operation.request;
    if (typeof receipt.replayed !== 'boolean' || receipt.stockId !== stockId ||
        receipt.freezerLayoutId !== freezerLayoutId || receipt.freezerBoxId !== freezerBoxId ||
        typeof receipt.locationId !== 'string' || !/^loc-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(receipt.locationId)) {
      throw new Error('Invalid normalized freezer placement receipt');
    }
    requireExactRecords(actual, new Map([[stockId, 'stock'], [receipt.locationId, 'location']]));
    return actual;
  }

  if (operation.workflow === 'mutate_normalized_recipe') {
    const { id, changes, linkedShopping } = operation.request.p_payload;
    if (typeof receipt.replayed !== 'boolean' || receipt.recipeId !== id || receipt.deleted !== (changes === null)) {
      throw new Error('Invalid normalized recipe mutation receipt');
    }
    requireExactRecords(actual, new Map([[id, 'meal'],...(linkedShopping?.shopping || []).map(entry=>[entry.id,'shopping'])]));
    return actual;
  }

  if (operation.workflow === 'assign_normalized_recipe_stock') {
    const { p_payload: { mealId, stockId, index } } = operation.request;
    if (typeof receipt.replayed !== 'boolean' || receipt.mealId !== mealId ||
        receipt.stockId !== stockId || receipt.index !== index ||
        typeof receipt.productId !== 'string' || !/^product-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(receipt.productId)) {
      throw new Error('Invalid normalized recipe assignment receipt');
    }
    requireExactRecords(actual, new Map([[mealId, 'meal']]));
    return actual;
  }

  if (operation.workflow === 'complete_normalized_dated_meal_plan') {
    const { planId, expected: plan } = operation.request.p_payload;
    const records = new Map([[planId, 'plan']]);
    if (typeof receipt.replayed !== 'boolean') throw new Error('Invalid due plan replay indicator');
    if (receipt.status === 'completed') {
      if (receipt.meal_id !== plan.mealId || !Number.isSafeInteger(receipt.shortfall) ||
          receipt.shortfall < 0 || receipt.shortfall > plan.portions) throw new Error('Invalid due plan receipt');
      if (receipt.shortfall < plan.portions) {
        if (typeof receipt.movement_id !== 'string' || !/^plan-op:[0-9a-f-]{36}$/u.test(receipt.movement_id)) {
          throw new Error('Invalid due plan movement');
        }
        records.set(plan.mealId, 'meal');
        records.set(receipt.movement_id, 'log');
      } else if (receipt.movement_id !== null) throw new Error('Unexpected due plan movement');
    } else if (!['superseded', 'before_activation', 'not_due'].includes(receipt.status) ||
        receipt.meal_id !== null || receipt.movement_id !== null || receipt.shortfall !== null) {
      throw new Error('Invalid due plan receipt');
    }
    requireExactRecords(actual, records);
    return actual;
  }

  if (operation.workflow === 'clear_normalized_meal_plan_history') {
    const { entries } = operation.request.p_payload;
    if (typeof receipt.replayed !== 'boolean') throw new Error('Invalid plan history cleanup receipt');
    requireExactRecords(actual, new Map(entries.map(entry => [entry.id, 'plan'])));
    return actual;
  }

  if (operation.workflow === 'set_normalized_dated_meal_plan') {
    const { date, mealId, portions } = operation.request.p_payload;
    const planId = 'plan:' + date;
    if (typeof receipt.replayed !== 'boolean' || receipt.planId !== planId ||
        receipt.mealId !== mealId || receipt.portions !== portions) {
      throw new Error('Invalid dated meal plan receipt');
    }
    requireExactRecords(actual, new Map([[planId, 'plan']]));
    return actual;
  }

  function isClosedLinkedShopping(id,kind,mealId,sourceId) {
    if (kind!=='shopping' || !id.startsWith('physical-manual:linked:')) return false;
    try {
      const key = JSON.parse(id.slice('physical-manual:linked:'.length));
      return Array.isArray(key) && key.length===3 && key[0]===mealId && key[1]===sourceId && typeof key[2]==='string';
    } catch { return false; }
  }

  if (operation.workflow === 'set_normalized_cooking_slot') {
    const { p_payload: { slot, mealId, expected: previous }, p_operation_id: op } = operation.request;
    const slotId = 'cook:' + slot;
    if (typeof receipt.replayed !== 'boolean' || receipt.slotId !== slotId ||
        receipt.mealId !== mealId || receipt.instanceId !== (mealId === null ? null : op)) {
      throw new Error('Invalid normalized cooking slot receipt');
    }
    const records = new Map([[slotId,'cook']]);
    if (previous) {
      if (actual.get(previous.mealId)==='meal') records.set(previous.mealId,'meal');
      for (const [id,kind] of actual) if (isClosedLinkedShopping(id,kind,previous.mealId,'cook:'+(previous.instanceId ?? previous.id))) records.set(id,kind);
    }
    requireExactRecords(actual,records);
    return actual;
  }

  if (operation.workflow === 'transfer_normalized_freezer_portions') {
    const { id, total } = operation.request.p_payload;
    if (typeof receipt.replayed !== 'boolean' || receipt.mealId !== id || receipt.total !== total) {
      throw new Error('Invalid freezer portion transfer receipt');
    }
    requireExactRecords(actual, new Map([[id, 'meal']]));
    return actual;
  }

  if (operation.workflow === 'adjust_normalized_freezer_portion') {
    const { p_payload: { mealId, size, delta }, p_operation_id } = operation.request;
    if (typeof receipt.replayed !== 'boolean' || receipt.mealId !== mealId ||
        receipt.size !== size || receipt.delta !== delta) {
      throw new Error('Invalid freezer portion adjustment receipt');
    }
    requireExactRecords(actual, new Map([[mealId, 'meal'], ['op:' + p_operation_id, 'log']]));
    return actual;
  }

  if (operation.workflow === 'adjust_normalized_closed_stock') {
    const { p_payload, p_operation_id } = operation.request;
    if (typeof receipt.replayed !== 'boolean' || !Number.isSafeInteger(receipt.closed) || receipt.closed < 0) {
      throw new Error('Invalid normalized adjustment receipt');
    }
    requireExactRecords(actual, new Map([
      [p_payload.stockId, 'stock'],
      ['op:' + p_operation_id, 'log']
    ]));
    return actual;
  }
  if (operation.workflow === 'set_normalized_shopping_suggestion_visibility') {
    const { id, hidden } = operation.request.p_payload;
    if (typeof receipt.replayed !== 'boolean' || receipt.hidden !== hidden || receipt.requirementId !== id) {
      throw new Error('Invalid shopping suggestion visibility receipt');
    }
    requireExactRecords(actual, new Map([['dismiss:' + id, 'shopping']]));
    return actual;
  }

  if (operation.workflow === 'clear_normalized_completed_shopping_items') {
    const { items } = operation.request.p_payload;
    if (typeof receipt.replayed !== 'boolean' || receipt.deletedCount !== items.length) {
      throw new Error('Invalid completed shopping cleanup receipt');
    }
    requireExactRecords(actual, new Map(items.map(item => [item.id, 'shopping'])));
    return actual;
  }

  if (operation.workflow === 'delete_normalized_manual_shopping_item') {
    const { id, expected } = operation.request.p_payload;
    if (typeof receipt.replayed !== 'boolean' || receipt.shoppingId !== id || receipt.deleted !== true) {
      throw new Error('Invalid manual shopping removal receipt');
    }
    requireExactRecords(actual, new Map([[id, 'shopping'],...(expected.recipeLink ? [[expected.recipeLink.recipeId,'meal']] : [])]));
    return actual;
  }

  if (operation.workflow === 'set_normalized_shopping_recommendations') {
    const { entries } = operation.request.p_payload;
    if (typeof receipt.replayed !== 'boolean' || receipt.recommendationCount !== entries.length) {
      throw new Error('Invalid shopping recommendation receipt');
    }
    requireExactRecords(actual, new Map(entries.map(entry => [entry.id, 'shopping'])));
    return actual;
  }

  if (operation.workflow === 'edit_normalized_manual_shopping_item') {
    const { id, name, qty } = operation.request.p_payload;
    if (typeof receipt.replayed !== 'boolean' || receipt.shoppingId !== id ||
        receipt.name !== name || receipt.qty !== qty) {
      throw new Error('Invalid manual shopping edit receipt');
    }
    requireExactRecords(actual, new Map([[id, 'shopping']]));
    return actual;
  }

  if (operation.workflow === 'mutate_normalized_restock_shopping_item') {
    const { p_payload: payload, p_operation_id: op } = operation.request;
    const item = payload.shopping;
    const expected = new Map([['check:' + item.id, 'shopping']]);
    if (typeof receipt.replayed !== 'boolean' || receipt.mode !== payload.mode || receipt.shoppingId !== item.id) {
      throw new Error('Invalid normalized restock receipt');
    }
    if (payload.mode === 'purchase') {
      if (receipt.addedPackages !== payload.packages ||
          receipt.remainingQuantity !== normalizedRestockPurchaseRemaining(item, payload.packages)) {
        throw new Error('Invalid normalized restock purchase receipt');
      }
      expected.set(item.id, 'shopping');
      expected.set(item.stockId, 'stock');
      expected.set('workflow:' + op + ':1', 'log');
    } else if (receipt.checked !== payload.checked) {
      throw new Error('Invalid normalized restock check receipt');
    }
    requireExactRecords(actual, expected);
    return actual;
  }

  if (operation.workflow === 'set_normalized_manual_shopping_checked') {
    const { id, checked } = operation.request.p_payload;
    if (typeof receipt.replayed !== 'boolean' || receipt.shoppingId !== id || receipt.checked !== checked) {
      throw new Error('Invalid manual shopping check receipt');
    }
    requireExactRecords(actual, new Map([[id, 'shopping']]));
    return actual;
  }

  if (['add_normalized_manual_shopping_item', 'add_promotion_to_shopping'].includes(operation.workflow)) {
    const id = operation.workflow === 'add_promotion_to_shopping' ? promotionShoppingId(operation.request.p_operation_id) : manualShoppingId(operation.request.p_operation_id);
    if (typeof receipt.replayed !== 'boolean' || receipt.shoppingId !== id) {
      throw new Error('Invalid manual shopping item receipt');
    }
    requireExactRecords(actual, new Map([[id, 'shopping']]));
    return actual;
  }

  if (operation.workflow === 'add_normalized_recipe_shortages') {
    if (typeof receipt.replayed !== 'boolean') throw new Error('Invalid normalized shortage receipt');
    const payload = operation.request.p_payload;
    requireExactRecords(actual,new Map(payload.linked ? [...payload.linked.recipes.map(entry=>[entry.id,'meal']),...payload.linked.shopping.map(entry=>[entry.id,'shopping'])] : payload.entries.map(entry=>[entry.id,'shopping'])));
    return actual;
  }
  if (operation.workflow === 'confirm_normalized_recipe_purchase') {
    const { p_payload: { shopping, target, packages, packageDetails }, p_operation_id } = operation.request;
    if (typeof receipt.replayed !== 'boolean' || receipt.remainingQuantity !==
      normalizedRecipePurchaseRemaining(shopping, target, packages, packageDetails)) {
      throw new Error('Invalid normalized recipe purchase receipt');
    }
    const newProduct = target.newProduct === true;
    const resolvedPlacement = newProduct || target.existingProduct === true;
    const stockId = resolvedPlacement ? receipt.stockId : target.stockId;
    const expected = new Map([
      [shopping.id, 'shopping'], [stockId, 'stock'], ['workflow:' + p_operation_id + ':1', 'log']
    ]);
    if (resolvedPlacement) {
      // A concurrent purchase can have created a placement. Existing products
      // may then use that authoritative row, including a migrated stock ID.
      const productId = newProduct ? 'product-' + p_operation_id : target.productId;
      if (receipt.productId !== productId || typeof stockId !== 'string' || !stockId.trim() ||
          (newProduct && !/^stock-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(stockId))) {
        throw new Error('Invalid new recipe purchase product or placement');
      }
      if (newProduct) expected.set(productId, 'product');
    }
    if (packageDetails !== undefined) expected.set(target.productId, 'product');
    const checkId = 'check:' + shopping.id;
    if (actual.has(checkId)) expected.set(checkId, 'shopping');
    requireExactRecords(actual, expected);
    return actual;
  }
  if (operation.workflow === 'complete_normalized_cooking' || operation.workflow === 'recook_normalized_meal') {
    const { p_payload: payload, p_operation_id: op } = operation.request;
    const complete = operation.workflow === 'complete_normalized_cooking';
    const mealId = complete ? payload.cook?.mealId : payload.mealId;
    if (typeof receipt.replayed !== 'boolean' || !mealId || actual.get(mealId) !== 'meal' ||
        (complete && actual.get(payload.cook.id) !== 'cook') ||
        !Array.isArray(receipt.used) || receipt.used.some(value => typeof value !== 'string') ||
        !Array.isArray(receipt.missing) || receipt.missing.some(value =>
          !value || typeof value.name !== 'string' || !Number.isFinite(value.qty) || value.qty <= 0) ||
        !Array.isArray(receipt.review) || receipt.review.some(value => typeof value !== 'string') ||
        ['cookedServings', 'freezerLayoutId', 'freezerBoxId'].some(key => receipt[key] !== payload[key]) ||
        [...actual].some(([id, kind]) => !(
          (id === mealId && kind === 'meal') || (complete && id === payload.cook.id && kind === 'cook') ||
          kind === 'stock' || (kind === 'log' && id.startsWith('workflow:' + op + ':')) ||
          isClosedLinkedShopping(id,kind,mealId,complete ? 'cook:'+(payload.cook.instanceId ?? payload.cook.id) : 'recommendation')
        ))) {
      throw new Error('Invalid normalized cooking receipt');
    }
    return actual;
  }
  validateProductConsumptionReceipt(operation, receipt);
  validateRestockShoppingReceipt(operation, receipt);
  if (operation.workflow === 'confirm_reviewed_shopping_purchase') validateReviewedShoppingReceipt(operation, receipt);
  if (operation.workflow === 'register_reviewed_receipt_purchase') validateReviewedReceiptPurchase(operation, receipt);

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
        && !(operation.workflow === 'save_kitchen_layout' && kind === 'kitchen_layout')
    )
  ) {
    throw new Error('Invalid inventory receipt kind');
  }

  if (operation.workflow === 'save_kitchen_layout') {
    requireExactRecords(actual, new Map([['kitchen-layout:household', 'kitchen_layout']]));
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
  // A scoped operation may only use the explicitly guarded normalized RPCs.
  // Reject unsupported old operation kinds before any attachment upload.
  if (context.scope.membershipId && (record.type !== OPERATION_TYPES.INVENTORY_WORKFLOW ||
      !isNormalizedInventoryWorkflow(operation.workflow))) {
    throw new TypeError('Unsupported membership-scoped operation');
  }
  const client = membershipMutationClient(context.client, context.scope);

  // Processing has already been durably persisted.
  // Complete all required uploads before the mutation RPC.
  await uploadOutboxAttachments(context, record);

  assertActive(context, record, 'processing');

  let receipt;

  switch (record.type) {
    case OPERATION_TYPES.INVENTORY_ADJUSTMENT:
      await confirmInventoryAdjustment(client, operation, () => context.isCurrent());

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
      if (isNormalizedInventoryWorkflow(operation.workflow)) {
        const { data, error, status } = operation.workflow === 'mutate_normalized_restock_shopping_item' &&
          operation.request.p_payload.mode === 'purchase'
          ? await rpcWithConsumptionReconciliation(client, operation.workflow, operation.request, () => context.isCurrent())
          : await client.rpc(operation.workflow, operation.request);
        if (error) throw {
          code: error.code,
          status: error.status ?? status,
          ...sanitizeManualStockConflict(record, error),
          ...sanitizeRecipeConflict(record, error)
        };
        receipt = data;
      } else {
        await confirmInventoryWorkflow(client, operation, () => context.isCurrent());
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
    expected
  );

  assertActive(context, record, 'confirmed');

  return snapshot;
}
