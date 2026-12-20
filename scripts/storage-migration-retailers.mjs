import { deriveMigrationId } from '../src/domain/migrationIdentity.js';
import { normalizeRetailerName } from '../src/domain/retailerAliases.js';

// Preserve the original store text on each expense. Generic or missing
// store names do not establish a retailer identity.
export async function planLegacyRetailers(expenseHeaders, reservedIds = []) {
  const groups = new Map();
  const usedIds = new Set(reservedIds);
  const keyFor = store => {
    if (store == null || (typeof store === 'string' && !store.trim())) return null;
    const key = normalizeRetailerName(store);
    return key === 'andere' ? null : key;
  };
  for (const expense of expenseHeaders) {
    const key = keyFor(expense.store);
    if (key === null) continue;
    if (!groups.has(key)) groups.set(key, new Set());
    groups.get(key).add(expense.store);
  }
  const retailers = [];
  const identities = new Map();
  for (const key of [...groups.keys()].sort()) {
    const id = await deriveMigrationId('retailer', 'legacy-shop', key);
    if (usedIds.has(id)) throw new TypeError('Retailer migration identity collision');
    usedIds.add(id);
    const aliases = [...groups.get(key)].sort();
    retailers.push({ id, name: aliases[0].trim(), aliases });
    identities.set(key, id);
  }
  return {
    retailers,
    expenseHeaders: expenseHeaders.map(expense => ({
      ...expense, retailerId: identities.get(keyFor(expense.store)) ?? null
    }))
  };
}
