import { describe, expect, test } from 'vitest';
import { effectiveLocationId, legacyLocationId, legacyLocationName } from '../../src/domain/legacyLocationSelection.js';
import { selectStockGroups } from '../../src/domain/householdSelectors.js';

const locations = [{ id: 'cabinet-a', name: 'Upper shelf' }, { id: 'cabinet-b', name: 'Lower shelf' }];

describe('BUG-143: legacy location ID boundary', () => {
  test('selects by ID and resolves a renamed location against the current records', () => {
    expect(effectiveLocationId('', locations)).toBe('cabinet-a');
    expect(effectiveLocationId('cabinet-b', locations)).toBe('cabinet-b');
    expect(legacyLocationId(locations, 'Lower shelf')).toBe('cabinet-b');
    const renamed = [locations[0], { ...locations[1], name: 'Cans' }];
    expect(legacyLocationName(renamed, 'cabinet-b')).toBe('Cans');
  });

  test('never substitutes the first location for a deleted selection or uses a name as an ID', () => {
    expect(effectiveLocationId('deleted', locations)).toBe('deleted');
    expect(effectiveLocationId('', [])).toBe('');
    expect(() => legacyLocationName(locations, 'deleted')).toThrow(RangeError);
    expect(() => legacyLocationName(locations, 'Upper shelf')).toThrow(RangeError);
    expect(() => legacyLocationName([], '')).toThrow(RangeError);
  });

  test('does not silently choose between identically named legacy locations', () => {
    const duplicates = [locations[0], { ...locations[1], name: locations[0].name }];
    expect(legacyLocationId(duplicates, 'Upper shelf')).toBe('');
    expect(() => legacyLocationName(duplicates, 'cabinet-a')).toThrow(RangeError);
    expect(() => legacyLocationName(duplicates, 'cabinet-b')).toThrow(RangeError);
    const stock = [{ id: 'stock-1', location: 'Upper shelf' }];
    expect(selectStockGroups(duplicates, stock, '').map(group => [group.cat.id, group.items]))
      .toEqual([['cabinet-a', []], ['cabinet-b', []], ['_other', stock]]);
  });
});
