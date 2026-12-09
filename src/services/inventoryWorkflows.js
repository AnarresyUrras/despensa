import { readPlanCompletion } from './mealPlanOperations.js';

const actions = new Set(['complete_cooking', 'register_purchase', 'set_shopping_done', 'recook_meal', 'create_cooked_meal', 'edit_inventory_item', 'delete_inventory_item', 'create_stock', 'add_catalog_stock']);
const kinds = new Set(['stock', 'meal', 'log', 'cook', 'purchase', 'shopping']);

export function createInventoryWorkflow(householdId, action, payload) {
  if (!actions.has(action)) throw new Error('Unsupported inventory workflow');
  return {
    workflow: action,
    request: { p_household_id: householdId, p_operation_id: crypto.randomUUID(), p_payload: structuredClone(payload) },
    confirmed: false
  };
}

export async function confirmInventoryWorkflow(client, operation) {
  if (operation.confirmed) return;
  const { data, error } = await client.rpc(operation.workflow, operation.request);
  if (error) throw error;
  if (data?.action !== operation.workflow || typeof data.replayed !== 'boolean' ||
      !Array.isArray(data.records) || !data.records.length ||
      data.records.some(r => !r || typeof r.id !== 'string' || !r.id || !kinds.has(r.kind)) ||
      new Set(data.records.map(r => r.id)).size !== data.records.length ||
      !Array.isArray(data.used) || data.used.some(x => typeof x !== 'string') ||
      !Array.isArray(data.missing) || data.missing.some(x => !x || typeof x.name !== 'string' || !Number.isFinite(x.qty) || x.qty <= 0)) {
    throw new Error('Ungültige Bestätigung der Bestandsänderung.');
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
    const before = original[key] ?? (Array.isArray(value) ? [] : typeof value === 'number' ? 0 : '');
    if (JSON.stringify(before) !== JSON.stringify(value)) {
      changes[key] = value;
      expected[key] = before;
    }
  }
  return { kind, id: original.id, expected, changes };
}
