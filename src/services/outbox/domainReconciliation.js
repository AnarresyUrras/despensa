// DOMAIN-01: read-only reconciliation of immutable v1 outbox intents.
// This adapter never acknowledges, deletes, translates or replays an entry.
const verifiedWorkflows = new Map([
  ['apply_household_mutation', 'household_mutation'],
  ['complete_outbox_meal_plan', 'inventory_workflow'],
  ['confirm_shopping_purchase', 'inventory_workflow'],
  ['complete_cooking', 'inventory_workflow'],
  ['register_purchase', 'inventory_workflow'],
  ['set_shopping_done', 'inventory_workflow'],
  ['recook_meal', 'inventory_workflow'],
  ['create_cooked_meal', 'inventory_workflow'],
  ['edit_inventory_item', 'inventory_workflow'],
  ['delete_inventory_item', 'inventory_workflow'],
  ['create_stock', 'inventory_workflow'],
  ['add_catalog_stock', 'inventory_workflow']
]);

const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exactKeys = (value, keys) => object(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

function checkSession(isCurrent) {
  if (typeof isCurrent !== 'function' || !isCurrent()) {
    throw new Error('Outbox session changed');
  }
}

async function readRpc(client, name, args, isCurrent) {
  checkSession(isCurrent);
  const { data, error } = await client.rpc(name, args);
  checkSession(isCurrent);
  if (error) throw error;
  return data;
}

export async function readHouseholdDomainState(client, scope, isCurrent) {
  if (!uuid(scope?.householdId) || !uuid(scope?.userId) || typeof scope.projectScope !== 'string' || !scope.projectScope) {
    throw new TypeError('Invalid outbox scope');
  }
  const data = await readRpc(client, 'get_household_domain_state', {
    p_household_id: scope.householdId
  }, isCurrent);
  if (!object(data) || data.householdId !== scope.householdId || ![1, 2].includes(data.domainVersion)) {
    throw new Error('Invalid household domain state');
  }
  return { householdId: data.householdId, domainVersion: data.domainVersion };
}

function ledgerRequest(entry) {
  const { rpc, request } = entry.payload;
  if (rpc === 'adjust_inventory_quantity') {
    if (entry.type !== 'inventory_adjustment' || !exactKeys(request, [
      'p_household_id', 'p_operation_id', 'p_item_id', 'p_quantity', 'p_delta'
    ]) || typeof request.p_item_id !== 'string' || !request.p_item_id.trim() ||
      !['closed', 'opened', 'M', 'S'].includes(request.p_quantity) ||
      !Number.isInteger(request.p_delta) || request.p_delta === 0 ||
      request.p_delta < -2147483648 || request.p_delta > 2147483647) {
      throw new TypeError('Invalid adjustment request');
    }
    return { item_id: request.p_item_id, quantity: request.p_quantity, delta: request.p_delta };
  }
  if (!verifiedWorkflows.has(rpc)) return null;
  if (entry.type !== verifiedWorkflows.get(rpc) || !exactKeys(request, [
    'p_household_id', 'p_operation_id', 'p_payload'
  ]) || !object(request.p_payload)) {
    throw new TypeError('Invalid workflow request');
  }
  return { action: rpc, payload: request.p_payload };
}

export async function reconcileLegacyOperation(client, scope, entry, isCurrent) {
  // The caller must bind the client and current-session callback to this scope.
  if (!scope || !entry || entry.schemaVersion !== 1 ||
    !['projectScope', 'userId', 'householdId'].every(key => entry[key] === scope[key]) ||
    !uuid(entry.operationId) || !object(entry.payload) || !object(entry.payload.request) ||
    entry.payload.request.p_household_id !== scope.householdId ||
    entry.payload.request.p_operation_id !== entry.operationId) {
    throw new TypeError('Outbox operation scope or identity mismatch');
  }
  const domain = await readHouseholdDomainState(client, scope, isCurrent);
  const decision = (status, reason) => ({ ...domain, operationId: entry.operationId, status, ...(reason ? { reason } : {}) });
  // A v1 result is informational, not permission to replay: cutover may follow.
  if (domain.domainVersion === 1) return decision('legacy_domain');
  const request = ledgerRequest(entry);
  if (request === null) return decision('review_required', 'unverified_ledger_contract');
  const receipt = await readRpc(client, 'get_household_operation_status', {
    p_household_id: scope.householdId,
    p_operation_id: entry.operationId,
    p_request: request
  }, isCurrent);
  if (!object(receipt) || receipt.householdId !== scope.householdId ||
    receipt.domainVersion !== 2 || receipt.operationId !== entry.operationId ||
    !['committed', 'not_found'].includes(receipt.status)) {
    throw new Error('Invalid operation receipt status');
  }
  return receipt.status === 'committed' ? decision('committed') : decision('review_required', 'receipt_not_found');
}
