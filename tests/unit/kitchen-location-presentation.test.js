import { describe, expect, it } from 'vitest';
import { withKitchenLocationNames, withKitchenStockLocationNames } from '../../src/domain/kitchenLocationPresentation.js';

const locations = [{ id: 'a', name: 'Armario 1' }, { id: 'b', name: 'Armario 2' }, { id: 'c', name: 'Haustiere' }];
const kitchen = { walls: [{ name: 'Puzzle wand', furniture: [{ locationId: 'a' }, { locationId: 'a' }] },
  { name: 'Window', furniture: [{ locationId: 'a' }, { locationId: 'b' }] }] };

describe('kitchen location labels', () => {
  it('qualifies all assigned locations, deduplicates walls and leaves unassigned names intact', () => {
    const before = structuredClone(locations);
    expect(withKitchenLocationNames(locations, kitchen)).toEqual([
      { ...locations[0], displayName: 'Puzzle wand / Window – Armario 1' },
      { ...locations[1], displayName: 'Window – Armario 2' },
      locations[2]
    ]);
    expect(locations).toEqual(before);
    expect(withKitchenLocationNames(locations, undefined)).toEqual(locations);
  });
  it('updates after a wall rename or unlink, never doubles a prefix', () => {
    const renamed = structuredClone(kitchen);
    renamed.walls[0].name = 'New wall';
    renamed.walls[1].furniture[0].locationId = null;
    expect(withKitchenLocationNames(locations, renamed)[0].displayName).toBe('New wall – Armario 1');
    expect(withKitchenLocationNames([{ id: 'b', name: 'Window – Window – Armario 2' }], kitchen)[0].displayName).toBe('Window – Armario 2');
    renamed.walls[0].furniture = [];
    expect(withKitchenLocationNames(locations, renamed)[0]).toEqual(locations[0]);
  });
  it('uses the normalized ID and preserves canonical stock fields for purchase and inventory operations', () => {
    const stock = [{ id: 's1', locationId: 'a', location: 'old display', closed: 3 }, { id: 's2', location: 'Armario 2' }, { id: 's3', location: 'Haustiere' }];
    const before = structuredClone(stock);
    expect(withKitchenStockLocationNames(stock, withKitchenLocationNames(locations, kitchen))).toEqual([
      { ...stock[0], displayLocation: 'Puzzle wand / Window – Armario 1' },
      { ...stock[1], displayLocation: 'Window – Armario 2' }, stock[2]
    ]);
    expect(stock).toEqual(before);
  });
});
