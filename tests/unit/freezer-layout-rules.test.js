import { describe, expect, test } from 'vitest';
import {
  createFreezerLayout,
  updateFreezerLayout,
  renameFreezerCompartment,
  removeFreezerLayout,
  groupFreezerMeals
} from '../../src/features/freezer/freezerLayoutRules.js';

const config = { name: 'Large freezer', levels: 2, rows: 1, columns: 3 };
const ids = () => {
  let id = 0;
  return () => String(++id);
};
const meal = (box, values = {}) => ({
  id: 'meal-1', name: 'Bolognese', box, location: 'Large freezer',
  portions: 5, small: 2, ...values
});

describe('FREEZER-01: configurable freezer layout', () => {
  test('creates a two-level grid with six unique compartments', () => {
    const layout = createFreezerLayout(config, ids());
    expect(layout.compartments).toHaveLength(6);
    expect(new Set(layout.compartments.map(box => box.id)).size).toBe(6);
    expect(layout.compartments.map(({ level, row, column }) => [level, row, column]))
      .toEqual([[0, 0, 0], [0, 0, 1], [0, 0, 2], [1, 0, 0], [1, 0, 1], [1, 0, 2]]);
  });

  test.each([
    { levels: 0 }, { rows: 1.5 }, { columns: -1 }, { columns: 11 },
    { levels: 10, rows: 10, columns: 10 }, { name: '  ' }
  ])('rejects invalid configuration %j', invalid => {
    expect(() => createFreezerLayout({ ...config, ...invalid }, ids())).toThrow();
  });

  test('keeps stable compartment identities and names on rename and resize', () => {
    const nextId = ids();
    const original = createFreezerLayout(config, nextId);
    const first = original.compartments[0];
    const renamed = renameFreezerCompartment(original, first.id, 'Meals');
    const resized = updateFreezerLayout(renamed, { ...config, name: 'Chest freezer', rows: 2 }, [], nextId);
    expect(resized.id).toBe(original.id);
    expect(resized.compartments).toHaveLength(12);
    for (const box of renamed.compartments) {
      expect(resized.compartments.find(item => item.id === box.id)).toEqual(box);
    }
    expect(original.compartments[0].name).toBe('Box 1');
    expect(resized.compartments[0].name).toBe('Meals');
    expect(new Set(resized.compartments.map(box => box.id)).size).toBe(12);
  });

  test('rejects an invalid or unknown compartment rename', () => {
    const layout = createFreezerLayout(config, ids());
    expect(() => renameFreezerCompartment(layout, layout.compartments[0].id, ' ')).toThrow();
    expect(() => renameFreezerCompartment(layout, 'missing', 'Meals')).toThrow();
  });

  test('prevents shrinking or deleting occupied compartments', () => {
    const layout = createFreezerLayout(config, ids());
    const food = [meal(layout.compartments[5].id)];
    expect(() => updateFreezerLayout(layout, { ...config, levels: 1 }, food)).toThrow('occupied');
    expect(() => removeFreezerLayout([layout], layout.id, food)).toThrow('occupied');
    const empty = [{ ...food[0], portions: 0, small: 0 }];
    expect(updateFreezerLayout(layout, { ...config, levels: 1 }, empty).compartments).toHaveLength(3);
    expect(removeFreezerLayout([layout], layout.id, empty)).toEqual([]);
    expect(layout.compartments).toHaveLength(6);
  });

  test('groups food across freezers, preserves empty boxes and highlights search matches', () => {
    const nextId = ids();
    const first = createFreezerLayout(config, nextId);
    const second = createFreezerLayout({ ...config, name: 'Small freezer', levels: 1, columns: 1 }, nextId);
    const meals = [
      meal(first.compartments[4].id),
      meal(first.compartments[4].id, { id: 'meal-2', name: 'Fabada', portions: 2, small: 0 }),
      meal(second.compartments[0].id, { id: 'meal-3', name: 'Bolognese soup' }),
      meal(first.compartments[0].id, { id: 'empty-recipe', portions: 0, small: 0 })
    ];
    const result = groupFreezerMeals([first, second], meals, ' BOLOGNESE ');
    expect(result.freezers[0].compartments[4]).toMatchObject({ medium: 5, small: 2, matches: true });
    expect(result.freezers[0].compartments[4].meals).toHaveLength(2);
    expect(result.freezers[0].compartments[0]).toMatchObject({ meals: [], medium: 0, small: 0, matches: false });
    expect(result.freezers[1].compartments[0].matches).toBe(true);
    expect(result.unassigned).toEqual([]);
    expect(first.compartments[4]).not.toHaveProperty('meals');
  });

  test('never guesses legacy free-text assignments or loses unmatched food', () => {
    const layout = createFreezerLayout(config, ids());
    const legacy = meal('Box 1');
    const missing = meal('', { id: 'meal-2', name: 'Soup' });
    const removed = meal('freezer-box:removed', { id: 'meal-3', name: 'Lasagne' });
    const result = groupFreezerMeals([layout], [legacy, missing, removed], 'soup');
    expect(result.unassigned).toEqual([legacy, missing, removed]);
    expect(result.unassignedMatches).toEqual([missing]);
    expect(result.freezers[0].compartments.every(box => box.meals.length === 0)).toBe(true);
  });
});

test('FREEZER-01: distributed portions are projected into each box without duplicate recipes', () => {
  const nextId = ids();
  const first = createFreezerLayout(config, nextId);
  const second = createFreezerLayout(config, nextId);
  const original = meal(first.compartments[0].id, {
    portions: 10, small: 2, portionLocations: [
      { location: first.name, box: first.compartments[0].id, medium: 6, small: 2 },
      { location: second.name, box: second.compartments[5].id, medium: 2, small: 0 }
    ]
  });
  const before = structuredClone(original);
  const { freezers, unassigned } = groupFreezerMeals([first, second], [original], 'bolognese');
  expect(unassigned).toEqual([]);
  expect(freezers[0].compartments[0]).toMatchObject({ medium: 6, small: 2, matches: true });
  expect(freezers[1].compartments[5]).toMatchObject({ medium: 2, small: 0, matches: true });
  expect(freezers[1].compartments[5].meals[0]).toMatchObject({ id: original.id, portions: 2, small: 0 });
  expect(freezers[1].compartments[5].meals[0]).not.toHaveProperty('portionLocations');
  expect(() => removeFreezerLayout([first, second], second.id, [original])).toThrow('occupied');
  expect(() => updateFreezerLayout(second, { ...config, levels: 1 }, [original])).toThrow('occupied');
  expect(original).toEqual(before);
});

test('localized box proposals preserve previously stored names during expansion', () => {
  const boxName = number => `Caja ${number}`;
  const layout = createFreezerLayout({ name: 'Nuevo congelador', levels: 1, rows: 1, columns: 1 }, undefined, boxName);
  expect(layout.compartments[0].name).toBe('Caja 1');
  const resized = updateFreezerLayout(layout, { ...layout, columns: 2 }, [], undefined, [], number => `Box ${number}`);
  expect(resized.compartments[0]).toEqual(layout.compartments[0]);
  expect(resized.compartments[1].name).toBe('Box 1');
});
