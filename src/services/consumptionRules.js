import { validateConsumptionRule } from '../domain/inventory/consumptionRules.js';

const columns = 'household_id,stock_id,revision,start_date,quantity,interval_count,interval_unit,minimum_stock,stock_unit,enabled,notifications_enabled,processed_occurrences';

export function decodeConsumptionRule(row, householdId, stockId) {
  if (!row || row.household_id !== householdId || row.stock_id !== stockId ||
      typeof row.revision !== 'string' || !row.revision ||
      typeof row.stock_unit !== 'string' || !row.stock_unit ||
      typeof row.notifications_enabled !== 'boolean' ||
      !Number.isSafeInteger(row.processed_occurrences) || row.processed_occurrences < 0) {
    throw new Error('Ungültige Verbrauchsregel.');
  }
  const rule = {
    startDate: row.start_date, quantity: row.quantity, interval: row.interval_count,
    intervalUnit: row.interval_unit, minimumStock: row.minimum_stock,
    enabled: row.enabled, notificationsEnabled: row.notifications_enabled
  };
  validateConsumptionRule(rule);
  return { ...rule, revision: row.revision, stockUnit: row.stock_unit, processedOccurrences: row.processed_occurrences };
}

export async function readConsumptionRule(client, householdId, stockId) {
  const { data, error } = await client.from('inventory_consumption_rules').select(columns)
    .eq('household_id', householdId).eq('stock_id', stockId).maybeSingle();
  if (error) throw error;
  return data === null ? null : decodeConsumptionRule(data, householdId, stockId);
}

export async function saveConsumptionRule(client, householdId, stockId, stockUnit, revision, rule) {
  validateConsumptionRule(rule);
  const { data, error } = await client.rpc('save_inventory_consumption_rule_checked', {
    p_household_id: householdId, p_stock_id: stockId, p_expected_unit: stockUnit,
    p_expected_revision: revision, p_rule: rule
  });
  if (error) throw error;
  const saved = decodeConsumptionRule(data, householdId, stockId);
  if (saved.stockUnit !== stockUnit) throw new Error('Verbrauchseinheit hat sich geändert.');
  return saved;
}

export async function deleteConsumptionRule(client, householdId, stockId, revision) {
  const { data, error } = await client.rpc('delete_inventory_consumption_rule', {
    p_household_id: householdId, p_stock_id: stockId, p_expected_revision: revision
  });
  if (error) throw error;
  if (data !== true && data !== false) throw new Error('Ungültige Löschbestätigung.');
}

// Read all rules through the existing SELECT policy. A server row limit is not
// an end-of-list signal: continue by primary key until an empty page arrives.
export async function readHouseholdConsumptionRules(client, householdId, { isCurrent = () => true } = {}) {
  const rules = new Map();
  let cursor = null;
  for (;;) {
    if (!isCurrent()) return null;
    let query = client.from('inventory_consumption_rules').select(columns).eq('household_id', householdId);
    if (cursor !== null) query = query.gt('stock_id', cursor);
    const { data, error } = await query.limit(500).order('stock_id', { ascending: true });
    if (!isCurrent()) return null;
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('Ungültige Verbrauchsregeln.');
    if (!data.length) return rules;
    for (const row of data) {
      if (typeof row?.stock_id !== 'string' || !row.stock_id || rules.has(row.stock_id)) {
        throw new Error('Ungültige Verbrauchsregeln.');
      }
      rules.set(row.stock_id, decodeConsumptionRule(row, householdId, row.stock_id));
    }
    cursor = data.at(-1).stock_id;
  }
}
