import { describe, expect, it } from 'vitest';
import { normalizeRetailerName, resolveRetailer, addRetailerAlias } from '../../src/domain/retailerAliases.js';

const retailers = [
  { id: 'rewe', name: 'REWE', aliases: ['REWE Markt GmbH'] },
  { id: 'dm', name: 'dm', aliases: [] }
];

describe('retailer aliases', () => {
  it('normalizes whitespace, case and Unicode', () => {
    expect(normalizeRetailerName('  REWE   Markt GmbH ')).toBe('rewe markt gmbh');
    expect(normalizeRetailerName('Cafe\u0301')).toBe(normalizeRetailerName('Café'));
  });

  it('matches exact normalized names and aliases', () => {
    expect(resolveRetailer(retailers, ' rewe ')).toBe(retailers[0]);
    expect(resolveRetailer(retailers, 'REWE markt GmbH')).toBe(retailers[0]);
    expect(resolveRetailer(retailers, 'REWE Express')).toBeNull();
    expect(resolveRetailer([], 'dm')).toBeNull();
  });

  it('learns an alias without mutating existing records', () => {
    const next = addRetailerAlias(retailers, 'dm', 'dm-drogerie markt');
    expect(resolveRetailer(next, 'DM-DROGERIE MARKT').id).toBe('dm');
    expect(retailers[1].aliases).toEqual([]);
  });

  it('does not duplicate a known alias', () => {
    expect(addRetailerAlias(retailers, 'rewe', ' rewe markt gmbh ')).toBe(retailers);
  });

  it('rejects aliases belonging to another retailer', () => {
    expect(() => addRetailerAlias(retailers, 'dm', 'REWE')).toThrow(RangeError);
  });

  it('rejects ambiguous existing aliases', () => {
    expect(() => resolveRetailer([
      ...retailers, { id: 'other', name: 'Other', aliases: ['rewe'] }
    ], 'REWE')).toThrow(RangeError);
  });

  it('rejects unknown retailer identifiers and empty names', () => {
    expect(() => addRetailerAlias(retailers, 'missing', 'Other')).toThrow(RangeError);
    expect(() => normalizeRetailerName(' ')).toThrow(TypeError);
  });
});
