import { expect, test } from 'vitest';
import { KITCHEN_PALETTE, KITCHEN_PRESETS, kitchenPresetPlacement } from '../../src/features/inventory/kitchenFurniturePresets.js';
import { KITCHEN_FURNITURE_TYPES, addKitchenFurniture, assertKitchenLayout } from '../../src/features/inventory/kitchenLayoutRules.js';

const wall = { id: 'wall:a', name: 'Wand A', width: 24, height: 14, furniture: [] };

test('presets cover each existing furniture type exactly once and use app colors', () => {
  expect(KITCHEN_PRESETS.map(item => item.type).sort()).toEqual([...KITCHEN_FURNITURE_TYPES].sort());
  for (const preset of KITCHEN_PRESETS) {
    expect(KITCHEN_PALETTE.some(item => item.color === preset.color)).toBe(true);
    const values = kitchenPresetPlacement(wall, preset.type);
    expect(values).toMatchObject({ ...preset, x: 0, y: 0, locationId: null });
    expect(() => assertKitchenLayout(addKitchenFurniture({ id: 'layout:a', walls: [wall] }, wall.id, values, [], () => 'test'))).not.toThrow();
  }
});

test('repeated presets receive distinct names and do not overlap or mutate the wall', () => {
  const first = { id: 'item:a', ...kitchenPresetPlacement(wall, 'upper-cabinet') };
  const occupied = { ...wall, furniture: [first] };
  const before = structuredClone(occupied);
  expect(kitchenPresetPlacement(occupied, first.type)).toMatchObject({ name: 'Oberschrank 2', x: 4, y: 0 });
  expect(occupied).toEqual(before);
});

test('reports no placement on a full wall', () => {
  const full = { ...wall, width: 1, height: 1, furniture: [{ x: 0, y: 0, width: 1, height: 1 }] };
  expect(kitchenPresetPlacement(full, 'refrigerator')).toBeNull();
});
