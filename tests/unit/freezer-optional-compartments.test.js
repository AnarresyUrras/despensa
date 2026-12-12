import { describe, expect, test } from 'vitest';
import {
  createFreezerLayout,
  updateFreezerLayout,
  findFreezerCompartment,
  hasUnavailableFreezerAssignment,
  setFreezerCompartmentEnabled
} from '../../src/features/freezer/freezerLayoutRules.js';

const config = { name: 'Test freezer', levels: 2, rows: 2, columns: 3 };
const position = { level: 0, row: 0, column: 1 };
const at = (layout, p) => layout.compartments.find(box =>
  box.level === p.level && box.row === p.row && box.column === p.column);
const fixture = () => {
  let id = 0;
  const makeId = () => String(++id);
  return { layout: createFreezerLayout(config, makeId), makeId };
};

describe('FREEZER-02: optional compartments', () => {
  test('removes a single empty compartment without changing any other box or level', () => {
    const { layout, makeId } = fixture();
    const removed = at(layout, position);
    const next = setFreezerCompartmentEnabled(layout, position, false, [], makeId);
    expect(next.compartments).toEqual(layout.compartments.filter(box => box.id !== removed.id));
    expect(findFreezerCompartment([next], removed.id)).toBeNull();
    expect(layout.compartments).toHaveLength(12);
  });

  test('keeps holes when saving, renaming or expanding an existing layout', () => {
    const { layout, makeId } = fixture();
    const sparse = setFreezerCompartmentEnabled(layout, position, false, [], makeId);
    const saved = updateFreezerLayout(sparse, { ...config, name: 'Renamed' }, [], makeId);
    expect(saved.compartments).toEqual(sparse.compartments);
    const expanded = updateFreezerLayout(saved, { ...config, rows: 3 }, [], makeId);
    expect(at(expanded, position)).toBeUndefined();
    expect(expanded.compartments).toHaveLength(17);
    for (const box of saved.compartments) expect(at(expanded, box)).toEqual(box);
  });

  test('reactivates a position with a fresh ID rather than reviving stale recipe assignments', () => {
    const { layout, makeId } = fixture();
    const removed = at(layout, position);
    const emptyRecipe = { id: 'empty-recipe', name: 'Soup', portions: 0, small: 0, box: removed.id, location: layout.name };
    const sparse = setFreezerCompartmentEnabled(layout, position, false, [emptyRecipe], makeId);
    const restored = setFreezerCompartmentEnabled(sparse, position, true, [emptyRecipe], makeId);
    expect(at(restored, position).id).not.toBe(removed.id);
    expect(restored.compartments).toHaveLength(12);
    expect(findFreezerCompartment([restored], removed.id)).toBeNull();
    expect(setFreezerCompartmentEnabled(restored, position, true, [], makeId)).toEqual(restored);
  });

  test('rejects removal of a compartment containing legacy or distributed portions', () => {
    const { layout, makeId } = fixture();
    const box = at(layout, position);
    const other = layout.compartments[0];
    const meal = { id: 'meal-1', name: 'Soup', portions: 3, small: 1, box: box.id, location: layout.name };
    const distributed = { ...meal, box: other.id, portionLocations: [
      { location: layout.name, box: other.id, medium: 2, small: 0 },
      { location: layout.name, box: box.id, medium: 0, small: 1 }
    ] };
    for (const food of [meal, distributed]) {
      expect(() => setFreezerCompartmentEnabled(layout, position, false, [food], makeId)).toThrow('occupied');
    }
    expect(at(layout, position)).toEqual(box);
  });

  test('allows a completely empty level and preserves it when saving', () => {
    const { layout, makeId } = fixture();
    const sparse = layout.compartments.filter(box => box.level === 0).reduce((current, box) =>
      setFreezerCompartmentEnabled(current, box, false, [], makeId), layout);
    expect(sparse.compartments).toEqual(layout.compartments.filter(box => box.level === 1));
    expect(updateFreezerLayout(sparse, config, [], makeId)).toEqual(sparse);
    const empty = sparse.compartments.reduce((current, box) =>
      setFreezerCompartmentEnabled(current, box, false, [], makeId), sparse);
    expect(updateFreezerLayout(empty, config, [], makeId).compartments).toEqual([]);
  });

  test('does not allow a removed compartment to be refilled through a stale empty recipe', () => {
    const { layout, makeId } = fixture();
    const removed = at(layout, position);
    const recipe = { id: 'empty', name: 'Soup', portions: 0, small: 0, box: removed.id, location: layout.name };
    const sparse = setFreezerCompartmentEnabled(layout, position, false, [recipe], makeId);
    const restored = setFreezerCompartmentEnabled(sparse, position, true, [recipe], makeId);
    const previous = { freezerLayouts: [sparse], freezerMeals: [recipe] };
    const next = { freezerLayouts: [restored], freezerMeals: [{ ...recipe, portions: 1 }] };
    expect(hasUnavailableFreezerAssignment(previous, next)).toBe(true);
    expect(hasUnavailableFreezerAssignment(previous, { ...next, freezerMeals: [recipe] })).toBe(false);
  });

  test.each([{ level: -1 }, { row: 2 }, { column: 3 }, { column: 0.5 }])(
    'rejects invalid coordinates %j', invalid => {
      const { layout, makeId } = fixture();
      expect(() => setFreezerCompartmentEnabled(layout, { ...position, ...invalid }, false, [], makeId)).toThrow();
    }
  );
});
