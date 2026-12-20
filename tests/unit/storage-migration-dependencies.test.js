import { describe, expect, test } from 'vitest';
import { assertPreservedDependencies } from '../../scripts/storage-migration-dependencies.mjs';

const before = {
  householdId: 'household-1', orphanRules: 0,
  rules: [{ stock_id: 'stock-1', processed_occurrences: 4, enabled: true }],
  ruleUnits: { 'stock-1': 'Packungen' },
  episodes: [{ id: 'episode-1' }],
  deliveries: [{ episode_id: 'episode-1', outcome: 'sent' }],
  preferences: [{ enabled: true }],
  operations: [{ operation_id: 'operation-1', result: { success: true } }]
};
const updates = [{ stockId: 'stock-1', fromStockUnit: 'Packungen', toStockUnit: 'packages' }];
const migrated = () => ({ ...structuredClone(before), ruleUnits: { 'stock-1': 'packages' } });

describe('migration dependency preservation', () => {
  test('allows only the planned counting unit change', () => {
    expect(() => assertPreservedDependencies(before, migrated(), updates)).not.toThrow();
  });

  test.each(['rules', 'episodes', 'deliveries', 'preferences', 'operations'])(
    'rejects loss of %s', key => {
      const after = migrated();
      after[key] = [];
      expect(() => assertPreservedDependencies(before, after, updates)).toThrow();
    }
  );

  test('rejects changed processed occurrences', () => {
    const after = migrated();
    after.rules[0].processed_occurrences = 0;
    expect(() => assertPreservedDependencies(before, after, updates)).toThrow();
  });

  test('rejects unplanned units and duplicate updates', () => {
    expect(() => assertPreservedDependencies(before, migrated(), [])).toThrow();
    expect(() => assertPreservedDependencies(before, migrated(), [...updates, ...updates])).toThrow();
  });

  test('rejects cross-household comparisons and orphan rules', () => {
    expect(() => assertPreservedDependencies(before, { ...migrated(), householdId: 'other' }, updates)).toThrow();
    expect(() => assertPreservedDependencies(before, { ...migrated(), orphanRules: 1 }, updates)).toThrow();
  });
});
