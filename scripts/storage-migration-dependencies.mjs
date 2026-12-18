import { isDeepStrictEqual } from 'node:util';

// Compare exact snapshots from the dependency export. Only explicitly
// planned counting-unit changes are permitted.
export function assertPreservedDependencies(before, after, updates) {
  if (!before?.householdId || before.householdId !== after?.householdId ||
      before.orphanRules !== 0 || after.orphanRules !== 0 ||
      !Array.isArray(updates)) {
    throw new Error('Invalid dependency snapshot scope');
  }
  for (const key of ['rules', 'episodes', 'deliveries', 'preferences', 'operations']) {
    if (!Array.isArray(before[key]) || !Array.isArray(after[key]) ||
        !isDeepStrictEqual(before[key], after[key])) {
      throw new Error('Protected dependency changed: ' + key);
    }
  }
  if (!before.ruleUnits || !after.ruleUnits ||
      Object.keys(before.ruleUnits).length !== before.rules.length ||
      Object.keys(after.ruleUnits).length !== after.rules.length) {
    throw new Error('Invalid rule unit snapshot');
  }
  const expected = new Map(Object.entries(before.ruleUnits));
  const seen = new Set();
  for (const update of updates) {
    if (seen.has(update.stockId) || !expected.has(update.stockId) ||
        expected.get(update.stockId) !== update.fromStockUnit ||
        typeof update.toStockUnit !== 'string' || !update.toStockUnit.trim()) {
      throw new Error('Invalid planned rule unit change');
    }
    seen.add(update.stockId);
    expected.set(update.stockId, update.toStockUnit);
  }
  if (!isDeepStrictEqual(Object.fromEntries(expected), after.ruleUnits)) {
    throw new Error('Unexpected rule unit change');
  }
}
