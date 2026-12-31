import { isPurchasePackageCorrection } from '../../domain/purchasePackageCorrection.js';
import { isLinkedRecipeShopping } from '../../domain/linkedRecipeShoppingContract.js';
import { isShoppingRecommendationMutation } from '../../domain/shoppingOptimizer.js';
import { isNormalizedRestockMutation } from '../../domain/normalizedRestockShopping.js';
import { isNormalizedCatalogOfferMutation } from '../../features/catalog/normalizedOffers.js';
import { isNormalizedRecipeMutation } from '../../domain/normalizedRecipeMutation.js';
import { isDatedMealPlanCompletion, isDatedMealPlanHistoryCleanup, isDatedMealPlanMutation } from '../../domain/normalizedDatedMealPlan.js';
import { isFreezerPortionAdjustment, isFreezerPortionTransfer } from '../../domain/normalizedFreezerPortion.js';
import { isShoppingVisibilityPayload } from '../../domain/normalizedShoppingVisibility.js';
import { isNormalizedShoppingCleanup } from '../../domain/normalizedShoppingCleanup.js';
import { isManualShoppingEdit, isManualShoppingRemoval } from '../../domain/normalizedManualShoppingEdit.js';
import { isManualShoppingCheck } from '../../domain/normalizedManualShoppingCheck.js';
import { isPromotionShoppingAdd } from '../../domain/promotionShopping.js';
import { isManualShoppingAdd } from '../../domain/normalizedManualShopping.js';
import { isExistingStockPayload } from '../../domain/normalizedExistingStock.js';
import { isPantryLocationMutation } from '../../domain/pantryLocationMutation.js';
import { isLocationRenamePayload } from '../../domain/pantryLocationRename.js';
import { isPantryStockTransfer } from '../../domain/pantryStockTransfer.js';
import { isNormalizedStockDeletion, isNormalizedStockEdit } from '../../domain/normalizedStockEdit.js';
import { isManualStockPayload } from '../../domain/normalizedManualStock.js';
import { newKitchenLocationItems } from '../../features/inventory/kitchenAutoLocations.js';
import { COOK_SLOTS } from '../../constants/mealPlanning.js';

export const OUTBOX_SCHEMA_VERSION = 1;

export const OPERATION_TYPES = Object.freeze({
  INVENTORY_ADJUSTMENT: 'inventory_adjustment',
  INVENTORY_WORKFLOW: 'inventory_workflow',
  HOUSEHOLD_MUTATION: 'household_mutation'
});

const workflowActions = new Set([
  'complete_cooking',
  'complete_normalized_cooking',
  'recook_normalized_meal',
  'set_normalized_cooking_slot',
  'set_normalized_dated_meal_plan',
  'complete_normalized_dated_meal_plan',
  'clear_normalized_meal_plan_history',
  'assign_normalized_recipe_stock',
  'mutate_normalized_recipe',
  'move_normalized_pantry_stock',
  'move_normalized_stock_to_freezer',
  'create_normalized_manual_stock',
  'create_existing_normalized_stock',
  'edit_normalized_stock',
  'delete_normalized_stock',
  'rename_normalized_pantry_location',
  'manage_normalized_pantry_location',
  'rename_pantry_location',
  'register_purchase',
  'register_normalized_purchase',
  'void_normalized_expense',
  'mutate_normalized_catalog_offer',
  'correct_normalized_purchase_packages',
  'adjust_normalized_closed_stock',
  'adjust_normalized_freezer_portion',
  'create_normalized_freezer_batch',
  'clear_normalized_freezer_batch',
  'edit_normalized_freezer_ingredient',
  'transfer_normalized_freezer_portions',
  'add_normalized_recipe_shortages',
  'add_normalized_manual_shopping_item',
  'add_promotion_to_shopping',
  'set_normalized_manual_shopping_checked',
  'edit_normalized_manual_shopping_item',
  'set_normalized_shopping_recommendations',
  'delete_normalized_manual_shopping_item',
  'clear_normalized_completed_shopping_items',
  'set_normalized_shopping_suggestion_visibility',
  'confirm_normalized_recipe_purchase',
  'register_receipt_purchase', 'register_reviewed_receipt_purchase',
  'confirm_shopping_purchase', 'confirm_reviewed_shopping_purchase', 'complete_outbox_meal_plan',
  'set_shopping_done',
  'recook_meal',
  'create_cooked_meal',
  'edit_inventory_item',
  'delete_inventory_item',
  'create_stock',
  'add_catalog_stock',
  'transfer_meal_portions',
  'save_kitchen_layout',
  'save_normalized_kitchen_layout',
  'save_normalized_kitchen_layout_with_locations',
  'mutate_normalized_freezer_layout',
  'add_restock_shopping_item',
  'add_normalized_restock_shopping_item',
  'mutate_normalized_restock_shopping_item',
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

export function createOutboxScope(projectUrl, userId, householdId, membershipId = null) {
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
    householdId: requireUuid(householdId, 'householdId'),
    ...(membershipId == null ? {} : { membershipId: requireUuid(membershipId, 'membershipId') })
  });
}

export function outboxScopeKey(scope) {
  const validated = createOutboxScope(
    scope?.projectScope,
    scope?.userId,
    scope?.householdId,
    scope?.membershipId
  );

  return JSON.stringify([
    validated.projectScope,
    validated.userId,
    validated.householdId,
    ...(validated.membershipId ? [validated.membershipId] : [])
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
  'freezer_layout',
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
    scope?.householdId,
    scope?.membershipId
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

    const payloadKey = operation.workflow === 'register_normalized_purchase' ? 'p_purchase' : 'p_payload';
    requireExactKeys(request, [
      'p_household_id',
      'p_operation_id',
      payloadKey
    ]);

    requireObject(request[payloadKey], 'workflow payload');
    if (operation.workflow === 'mutate_normalized_catalog_offer' && !isNormalizedCatalogOfferMutation(request[payloadKey])) {
      throw new TypeError('Invalid normalized catalog mutation');
    }
    if (operation.workflow === 'correct_normalized_purchase_packages' && !isPurchasePackageCorrection(request[payloadKey])) {
      throw new TypeError('Invalid historical purchase package correction');
    }
    if (operation.workflow === 'void_normalized_expense') {
      const payload = request[payloadKey];
      requireExactKeys(payload, ['id', 'expected', 'stockAdjustments']);
      requireNonEmptyString(payload.id, 'expense ID');
      if (payload.expected?.id !== payload.id || !Array.isArray(payload.expected.lines) ||
          !Array.isArray(payload.stockAdjustments) || payload.stockAdjustments.length > 100) {
        throw new TypeError('Invalid expense correction');
      }
      const seen = new Set();
      for (const adjustment of payload.stockAdjustments) {
        requireExactKeys(adjustment, ['expected', 'closed']);
        const before = adjustment.expected;
        requireNonEmptyString(before?.id, 'stock ID');
        if (seen.has(before.id) || !Number.isSafeInteger(before.closed) ||
            !Number.isSafeInteger(adjustment.closed) || adjustment.closed < 0 ||
            adjustment.closed === before.closed || !payload.expected.lines.some(line =>
              line.productId && line.locationId && line.productId === before.productId && line.locationId === before.locationId)) {
          throw new TypeError('Invalid or unrelated stock recount');
        }
        seen.add(before.id);
      }
    }

    if (operation.workflow === 'create_normalized_freezer_batch') {
      const payload = request[payloadKey];
      requireExactKeys(payload, ['meal']);
      const meal = payload.meal;
      if (meal?.id !== operationId || !Array.isArray(meal.ingredients) || !Number.isSafeInteger(meal.portions) ||
          meal.portions < 1 || (meal.small ?? 0) !== 0) throw new TypeError('Invalid new freezer batch');
    }
    if (operation.workflow === 'clear_normalized_freezer_batch' || operation.workflow === 'edit_normalized_freezer_ingredient') {
      const payload = request[payloadKey];
      const editing = operation.workflow === 'edit_normalized_freezer_ingredient';
      requireExactKeys(payload, editing ? ['id', 'expected', 'changes'] : ['id', 'expected']);
      requireNonEmptyString(payload.id, 'freezer batch ID');
      if (payload.expected?.id !== payload.id) throw new TypeError('Invalid freezer batch snapshot');
      if (editing) requireExactKeys(payload.changes, ['name','date','category','freezerItemType']);
      else if (!Number.isSafeInteger(payload.expected.portions) || payload.expected.portions < 1) throw new TypeError('Invalid freezer quantity');
    }

    if (['save_normalized_kitchen_layout', 'save_normalized_kitchen_layout_with_locations'].includes(operation.workflow)) {
      const payload = request[payloadKey];
      const automatic = operation.workflow === 'save_normalized_kitchen_layout_with_locations';
      requireExactKeys(payload, automatic ? ['expected', 'next', 'autoLocations'] : ['expected', 'next']);
      if (payload.next?.id !== 'kitchen-layout:household' || !Array.isArray(payload.next.walls) ||
          (payload.expected !== null && payload.expected?.id !== 'kitchen-layout:household')) {
        throw new TypeError('Invalid normalized kitchen layout');
      }
      if (automatic) {
        const ids = newKitchenLocationItems(payload.expected, payload.next).map(({ item }) => item.id);
        const creations = payload.autoLocations;
        if (!Array.isArray(creations) || creations.length !== ids.length ||
            new Set(creations.map(entry => entry.itemId)).size !== ids.length ||
            new Set(creations.map(entry => entry.locationId)).size !== ids.length) {
          throw new TypeError('Invalid automatic kitchen locations');
        }
        creations.forEach(entry => {
          requireExactKeys(entry, ['itemId', 'locationId']);
          if (!ids.includes(entry.itemId) || typeof entry.locationId !== 'string' || !entry.locationId.startsWith('loc-')) {
            throw new TypeError('Invalid automatic kitchen location');
          }
          requireUuid(entry.locationId.slice(4), 'automatic kitchen location ID');
        });
      }
    }
    if (operation.workflow === 'mutate_normalized_freezer_layout') {
      const payload = request[payloadKey];
      requireExactKeys(payload, ['id', 'expectedLayouts', 'next']);
      const layoutId = id => typeof id === 'string' && id.startsWith('freezer-layout:') && id.length >= 16;
      if (!layoutId(payload.id) || !Array.isArray(payload.expectedLayouts) || payload.expectedLayouts.length > 100 ||
          payload.expectedLayouts.some(layout => !layoutId(layout?.id)) ||
          new Set(payload.expectedLayouts.map(layout => layout.id)).size !== payload.expectedLayouts.length ||
          (payload.next === null ? !payload.expectedLayouts.some(layout => layout.id === payload.id) :
            payload.next?.id !== payload.id || !Array.isArray(payload.next.compartments))) {
        throw new TypeError('Invalid normalized freezer layout');
      }
    }
    if (['rename_normalized_pantry_location', 'rename_pantry_location'].includes(operation.workflow) && !isLocationRenamePayload(request[payloadKey])) {
      throw new TypeError('Invalid pantry location rename payload');
    }
    if (operation.workflow === 'manage_normalized_pantry_location' && !isPantryLocationMutation(request[payloadKey])) {
      throw new TypeError('Invalid pantry location mutation payload');
    }
    if (operation.workflow === 'delete_normalized_stock' && !isNormalizedStockDeletion(request[payloadKey])) {
      throw new TypeError('Invalid normalized stock deletion');
    }
    if (operation.workflow === 'edit_normalized_stock' && !isNormalizedStockEdit(request[payloadKey])) {
      throw new TypeError('Invalid normalized stock edit');
    }
    if (operation.workflow === 'create_existing_normalized_stock' && !isExistingStockPayload(request[payloadKey])) {
      throw new TypeError('Invalid existing product placement payload');
    }
    if (operation.workflow === 'create_normalized_manual_stock' && !isManualStockPayload(request[payloadKey])) {
      throw new TypeError('Invalid manual stock payload');
    }
    if (operation.workflow === 'move_normalized_pantry_stock' && !isPantryStockTransfer(request[payloadKey])) {
      throw new TypeError('Invalid pantry stock transfer');
    }
    if (operation.workflow === 'move_normalized_stock_to_freezer') {
      const payload = request[payloadKey];
      requireExactKeys(payload, ['stockId', 'freezerLayoutId', 'freezerBoxId', 'expectedLocationId', 'expectedFreezerBoxId']);
      requireNonEmptyString(payload.stockId, 'stock ID');
      requireNonEmptyString(payload.expectedLocationId, 'previous location ID');
      if (typeof payload.freezerLayoutId !== 'string' || !/^freezer-layout:.+$/u.test(payload.freezerLayoutId) ||
          typeof payload.freezerBoxId !== 'string' || !/^freezer-box:.+$/u.test(payload.freezerBoxId) ||
          (payload.expectedFreezerBoxId !== null && (typeof payload.expectedFreezerBoxId !== 'string' ||
            !/^freezer-box:.+$/u.test(payload.expectedFreezerBoxId)))) {
        throw new TypeError('Invalid freezer destination');
      }
    }

    if (operation.workflow === 'mutate_normalized_recipe' && !isNormalizedRecipeMutation(request[payloadKey])) {
      throw new TypeError('Invalid normalized recipe mutation');
    }

    if (operation.workflow === 'assign_normalized_recipe_stock') {
      const payload = request[payloadKey];
      requireExactKeys(payload, ['mealId', 'stockId', 'index', 'expectedIngredients']);
      requireNonEmptyString(payload.mealId, 'recipe ID');
      requireNonEmptyString(payload.stockId, 'stock ID');
      if (!Number.isInteger(payload.index) || payload.index < 0 ||
          !Array.isArray(payload.expectedIngredients) || payload.index >= payload.expectedIngredients.length) {
        throw new TypeError('Invalid ingredient index');
      }
      requireObject(payload.expectedIngredients[payload.index], 'expected ingredient');
    }

    if (operation.workflow === 'complete_normalized_dated_meal_plan' && !isDatedMealPlanCompletion(request[payloadKey])) {
      throw new TypeError('Invalid dated meal plan completion');
    }
    if (operation.workflow === 'clear_normalized_meal_plan_history' && !isDatedMealPlanHistoryCleanup(request[payloadKey])) {
      throw new TypeError('Invalid dated meal plan history cleanup');
    }
    if (operation.workflow === 'set_normalized_dated_meal_plan' && !isDatedMealPlanMutation(request[payloadKey])) {
      throw new TypeError('Invalid dated meal plan mutation');
    }

    if (operation.workflow === 'set_normalized_cooking_slot') {
      const payload = request[payloadKey];
      requireExactKeys(payload, ['slot', 'mealId', 'expected']);
      if (!Number.isInteger(payload.slot) || payload.slot < 1 || payload.slot > COOK_SLOTS) {
        throw new TypeError('Invalid cooking slot');
      }
      if (payload.mealId !== null) requireNonEmptyString(payload.mealId, 'recipe ID');
      if (payload.expected !== null) {
        requireObject(payload.expected, 'expected cooking slot');
        if (payload.expected.id !== 'cook:' + payload.slot) throw new TypeError('Wrong expected cooking slot');
      } else if (payload.mealId === null) {
        throw new TypeError('Cannot remove an empty cooking slot');
      }
    }

    if (operation.workflow === 'transfer_normalized_freezer_portions' && !isFreezerPortionTransfer(request[payloadKey])) {
      throw new TypeError('Invalid freezer portion transfer');
    }

    if (operation.workflow === 'adjust_normalized_freezer_portion' && !isFreezerPortionAdjustment(request[payloadKey])) {
      throw new TypeError('Invalid freezer portion adjustment');
    }

    if (operation.workflow === 'adjust_normalized_closed_stock') {
      const payload = request[payloadKey];
      requireExactKeys(payload, ['stockId', 'delta']);
      requireNonEmptyString(payload.stockId, 'stockId');
      if (!Number.isInteger(payload.delta) || payload.delta === 0 ||
          payload.delta < -2147483648 || payload.delta > 2147483647) {
        throw new TypeError('Invalid inventory delta');
      }
    }

    if (operation.workflow === 'set_normalized_shopping_suggestion_visibility' && !isShoppingVisibilityPayload(request[payloadKey])) {
      throw new TypeError('Invalid shopping suggestion visibility payload');
    }

    if (operation.workflow === 'clear_normalized_completed_shopping_items' && !isNormalizedShoppingCleanup(request[payloadKey])) {
      throw new TypeError('Invalid completed shopping cleanup payload');
    }

    if (operation.workflow === 'delete_normalized_manual_shopping_item' && !isManualShoppingRemoval(request[payloadKey])) {
      throw new TypeError('Invalid manual shopping removal payload');
    }

    if (operation.workflow === 'set_normalized_shopping_recommendations' && !isShoppingRecommendationMutation(request[payloadKey])) {
      throw new TypeError('Invalid shopping recommendation mutation');
    }

    if (operation.workflow === 'edit_normalized_manual_shopping_item' && !isManualShoppingEdit(request[payloadKey])) {
      throw new TypeError('Invalid manual shopping edit payload');
    }

    if (operation.workflow === 'mutate_normalized_restock_shopping_item' && !isNormalizedRestockMutation(request[payloadKey])) {
      throw new TypeError('Invalid normalized restock shopping mutation');
    }

    if (operation.workflow === 'set_normalized_manual_shopping_checked' && !isManualShoppingCheck(request[payloadKey])) {
      throw new TypeError('Invalid manual shopping check payload');
    }

    if (operation.workflow === 'add_promotion_to_shopping' && !isPromotionShoppingAdd(request[payloadKey])) {
      throw new TypeError('Invalid promotion shopping payload');
    }

    if (operation.workflow === 'add_normalized_manual_shopping_item' && !isManualShoppingAdd(request[payloadKey])) {
      throw new TypeError('Invalid manual shopping item payload');
    }

    if (operation.workflow === 'add_normalized_recipe_shortages') {
      const payload = request[payloadKey];
      if (Object.hasOwn(payload,'linked')) {
        requireExactKeys(payload,['linked']);
        if (!isLinkedRecipeShopping(payload.linked)) throw new TypeError('Invalid linked recipe shopping payload');
      } else {
      requireExactKeys(payload, ['entries']);
      if (!Array.isArray(payload.entries) || !payload.entries.length || payload.entries.length > 500) {
        throw new TypeError('Invalid recipe shortage entries');
      }
      const ids = new Set();
      for (const entry of payload.entries) {
        requireObject(entry, 'recipe shortage entry');
        requireExactKeys(entry, ['id', 'name', 'qty', 'unit', 'expected']);
        requireNonEmptyString(entry.id, 'shortage ID');
        requireNonEmptyString(entry.name, 'ingredient name');
        if (!entry.id.startsWith('physical-manual:') || ids.has(entry.id) ||
            !['g', 'ml', 'Stk'].includes(entry.unit) || !Number.isFinite(entry.qty) ||
            entry.qty <= 0 || entry.qty > Number.MAX_SAFE_INTEGER) {
          throw new TypeError('Invalid recipe shortage entry');
        }
        if (entry.expected !== null) requireObject(entry.expected, 'expected shopping row');
        ids.add(entry.id);
      }
      }
    }

    if (operation.workflow === 'confirm_normalized_recipe_purchase') {
      const payload = request[payloadKey];
      const learnsPackaging = Object.hasOwn(payload, 'packageDetails');
      requireExactKeys(payload, learnsPackaging
        ? ['shopping', 'target', 'packages', 'packageDetails'] : ['shopping', 'target', 'packages']);
      requireObject(payload.shopping, 'expected shopping row');
      requireObject(payload.target, 'expected stock target');
      requireNonEmptyString(payload.shopping.id, 'shopping ID');
      if (learnsPackaging) {
        const details = requireObject(payload.packageDetails, 'explicit package details');
        requireExactKeys(details, ['packSize', 'packUnit']);
        if (payload.target.newProduct === true || payload.target.packSize !== null ||
            payload.target.packUnit !== null || !Number.isFinite(details.packSize) ||
            details.packSize <= 0 || !['g','ml','pieces'].includes(details.packUnit)) {
          throw new TypeError('Invalid explicit package details');
        }
      }
      if (payload.target.newProduct === true) {
        requireExactKeys(payload.target, ['newProduct','name','locationId','stockUnit','packSize','packUnit']);
        requireNonEmptyString(payload.target.name, 'product name');
        requireNonEmptyString(payload.target.locationId, 'location ID');
      } else if (payload.target.existingProduct === true) {
        requireExactKeys(payload.target, ['existingProduct','productId','locationId','stockUnit','packSize','packUnit']);
        requireNonEmptyString(payload.target.productId, 'product ID');
        requireNonEmptyString(payload.target.locationId, 'location ID');
      } else {
        requireNonEmptyString(payload.target.stockId, 'stock ID');
      }
      if (!Number.isSafeInteger(payload.packages) || payload.packages <= 0 ||
          !payload.shopping.id.startsWith('physical-manual:')) {
        throw new TypeError('Invalid reviewed normalized purchase');
      }
    }

    if (operation.workflow === 'apply_household_mutation') {
      validateHouseholdChanges(request.p_payload);
      type = OPERATION_TYPES.HOUSEHOLD_MUTATION;
    } else {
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
