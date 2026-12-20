import { describe, expect, it } from 'vitest';
import { fromNormalizedRows, toNormalizedRows, isNormalizedStorageRow } from '../../src/domain/normalizedHousehold.js';

const householdId = 'household-test';
const first = 'retailer-00000000-0000-8000-8000-000000000001';
const second = 'retailer-00000000-0000-8000-8000-000000000002';
const row = (id, name, aliases = []) => ({
  household_id: householdId, id, kind: 'retailer', data: { id, name, aliases }
});

describe('normalized retailers', () => {
  it('round-trips retailer identities and original aliases', () => {
    const source = [row(first, 'REWE', ['Rewe', 'REWE Markt'])];
    expect(toNormalizedRows(fromNormalizedRows(source, householdId), householdId)).toEqual(source);
    expect(isNormalizedStorageRow(source[0])).toBe(true);
  });

  it('initializes an empty retailer list', () => {
    expect(fromNormalizedRows([], householdId).retailers).toEqual([]);
  });

  it('rejects ambiguous normalized aliases', () => {
    expect(() => fromNormalizedRows([
      row(first, 'REWE', ['Rewe Markt']), row(second, 'Other', [' rewe  markt '])
    ], householdId)).toThrow('ambiguous retailer alias');
  });

  it('rejects invalid retailer identity and blank aliases', () => {
    expect(() => fromNormalizedRows([row('invalid', 'REWE')], householdId)).toThrow();
    expect(() => fromNormalizedRows([row(first, 'REWE', [' '])], householdId)).toThrow();
  });

  it('rejects rows from another household', () => {
    expect(() => fromNormalizedRows([
      { ...row(first, 'REWE'), household_id: 'other' }
    ], householdId)).toThrow();
  });

  it('permits the same identity in independent household snapshots', () => {
    const source = row(first, 'REWE');
    expect(fromNormalizedRows([source], householdId).retailers[0].id).toBe(first);
    expect(fromNormalizedRows([{ ...source, household_id: 'other' }], 'other').retailers[0].id).toBe(first);
  });
});
