import { describe, expect, test } from 'vitest';
import { KITCHEN_LAYOUT_ID, replaceKitchenLayout } from '../../src/features/inventory/kitchenLayoutPersistence.js';

const draft = { id: 'temporary', walls: [{ id: 'wall:a', name: 'Wand A', width: 10, height: 10, furniture: [] }] };
const data = { stock: [{ id: 'stock:a', closed: 3 }], categories: [{ id: 'cat:a' }], freezerLog: [{ id: 'log:a' }] };

describe('Kitchen persistence', () => {
  test('creates one stable layout without changing stock, locations or history', () => {
    const before = structuredClone(data);
    const next = replaceKitchenLayout(data, null, draft);
    expect(next.kitchenLayouts).toEqual([{ ...draft, id: KITCHEN_LAYOUT_ID }]);
    expect(data).toEqual(before);
    expect(next.stock).toBe(data.stock);
    expect(next.categories).toBe(data.categories);
    expect(next.freezerLog).toBe(data.freezerLog);
    expect(next.kitchenLayouts[0].walls).not.toBe(draft.walls);
  });

  test('preserves the record identity on subsequent saves and rejects a stale draft', () => {
    const first = replaceKitchenLayout(data, null, draft);
    const empty = { ...draft, walls: [] };
    const next = replaceKitchenLayout(first, first.kitchenLayouts[0], empty);
    expect(next.kitchenLayouts).toEqual([{ id: KITCHEN_LAYOUT_ID, walls: [] }]);
    expect(() => replaceKitchenLayout(next, first.kitchenLayouts[0], draft)).toThrow(/changed/);
    expect(() => replaceKitchenLayout(first, null, draft)).toThrow(/changed/);
  });

  test('rejects invalid geometry and leaves the prior layout untouched', () => {
    const first = replaceKitchenLayout(data, null, draft);
    const before = structuredClone(first);
    const invalid = { ...draft, walls: [{ ...draft.walls[0], width: 0 }] };
    expect(() => replaceKitchenLayout(first, first.kitchenLayouts[0], invalid)).toThrow();
    expect(first).toEqual(before);
  });
});
