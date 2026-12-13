import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  addKitchenFurniture, addKitchenWall, assertKitchenLayout, createKitchenLayout, findKitchenFurnitureSpace,
  kitchenPointerChanges, kitchenRectanglesOverlap, projectKitchenInventory, removeKitchenFurniture,
  removeKitchenWall, updateKitchenFurniture, updateKitchenWall
} from '../../src/features/inventory/kitchenLayoutRules.js';

const categories = [{ id: 'cat:a', name: 'Fictional pantry' }, { id: 'cat:b', name: 'Fictional shelf' }];
const product = { id: 'stock:a', name: 'Fictional rice', location: categories[0].name, closed: 3, opened: 1 };
const groups = [
  { cat: categories[0], items: [product] },
  { cat: categories[1], items: [] },
  { cat: { id: '_other', name: 'Sonstige' }, items: [{ id: 'stock:b', name: 'Fictional tea' }], virtual: true }
];
const config = { type: 'upper-cabinet', name: 'Cabinet', color: '#E3EDDF', x: 0, y: 0, width: 4, height: 3, locationId: 'cat:a' };
function fixture() {
  let counter = 0;
  const makeId = () => String(++counter);
  let layout = createKitchenLayout(makeId);
  layout = addKitchenWall(layout, { name: 'Wall A' }, makeId);
  layout = addKitchenWall(layout, { name: 'Wall B' }, makeId);
  const wallId = layout.walls[0].id;
  layout = addKitchenFurniture(layout, wallId, config, categories, makeId);
  return { layout, wallId, itemId: layout.walls[0].furniture[0].id, makeId };
}

test('creates independent walls and accepts furniture touching at an edge', () => {
  const { layout, wallId, makeId } = fixture();
  const next = addKitchenFurniture(layout, wallId, { ...config, x: 4, locationId: null }, categories, makeId);
  assert.equal(next.walls[0].furniture.length, 2);
  assert.equal(layout.walls[0].furniture.length, 1);
  assert.equal(kitchenRectanglesOverlap(next.walls[0].furniture[0], next.walls[0].furniture[1]), false);
  assert.equal(next.walls[1].furniture.length, 0);
});

test('rejects overlaps, zero sizes, fractions and out-of-bounds geometry', () => {
  const { layout, wallId, makeId } = fixture();
  for (const changes of [{ x: 1 }, { x: -1 }, { x: 23 }, { width: 0 }, { y: 0.5 }, { height: Infinity }]) {
    assert.throws(() => addKitchenFurniture(layout, wallId, { ...config, ...changes }, categories, makeId), RangeError);
  }
  assert.equal(layout.walls[0].furniture.length, 1);
});

test('renames, moves and resizes furniture without changing its identity or inventory mapping', () => {
  const { layout, wallId, itemId } = fixture();
  const next = updateKitchenFurniture(layout, wallId, itemId, { id: 'forged', name: 'New name', x: 5, width: 6, color: '#FFFFFF' }, categories);
  assert.equal(next.walls[0].furniture[0].id, itemId);
  assert.equal(next.walls[0].furniture[0].locationId, 'cat:a');
  assert.equal(next.walls[0].furniture[0].x, 5);
  assert.equal(next.walls[0].furniture[0].width, 6);
  assert.equal(next.walls[0].furniture[0].name, 'New name');
  assert.equal(layout.walls[0].furniture[0].name, 'Cabinet');
});

test('rejects shrinking a wall below furniture and moving into another item', () => {
  const { layout, wallId, itemId, makeId } = fixture();
  assert.throws(() => updateKitchenWall(layout, wallId, { width: 3 }), RangeError);
  const next = addKitchenFurniture(layout, wallId, { ...config, x: 4, locationId: null }, categories, makeId);
  assert.throws(() => updateKitchenFurniture(next, wallId, itemId, { x: 2 }, categories), RangeError);
});

test('rejects unknown categories, non-storage mappings and invalid colors', () => {
  const { layout, wallId, itemId, makeId } = fixture();
  assert.throws(() => updateKitchenFurniture(layout, wallId, itemId, { locationId: 'missing' }, categories), /Unknown storage location/);
  assert.throws(() => updateKitchenFurniture(layout, wallId, itemId, { color: 'url(example)' }, categories), /Invalid furniture color/);
  assert.throws(() => addKitchenFurniture(layout, wallId, { ...config, x: 4, type: 'oven' }, categories, makeId), /cannot store inventory/);
});

test('projects matching products across walls using stable location IDs', () => {
  const { layout, makeId } = fixture();
  const next = addKitchenFurniture(layout, layout.walls[1].id, { ...config, name: 'Different cabinet label' }, categories, makeId);
  const projected = projectKitchenInventory(next, groups, ' RICE ');
  assert.equal(projected.walls[0].furniture[0].matchCount, 1);
  assert.equal(projected.walls[1].furniture[0].matchCount, 1);
  assert.deepEqual(projected.walls[0].furniture[0].items, [product]);
  assert.deepEqual(projected.unassigned.map(group => group.cat.id), ['cat:b', '_other']);
});

test('removing furniture or an entire wall leaves existing inventory accessible', () => {
  const { layout, wallId, itemId } = fixture();
  const before = structuredClone(groups);
  for (const next of [removeKitchenFurniture(layout, wallId, itemId), removeKitchenWall(layout, wallId)]) {
    assert.deepEqual(projectKitchenInventory(next, groups).unassigned, groups);
  }
  assert.deepEqual(groups, before);
});

test('stale mappings are not reassigned by label and virtual groups remain accessible', () => {
  const { layout } = fixture();
  const renamedCategory = { id: 'cat:new', name: categories[0].name };
  const replacementGroups = [{ cat: renamedCategory, items: [product] }, groups[2]];
  const projected = projectKitchenInventory(layout, replacementGroups, 'rice');
  assert.equal(projected.walls[0].furniture[0].location, null);
  assert.equal(projected.walls[0].furniture[0].matchCount, 0);
  assert.deepEqual(projected.unassigned, replacementGroups);
});

test('rejects duplicate furniture identities across walls', () => {
  const { layout } = fixture();
  const invalid = structuredClone(layout);
  invalid.walls[1].furniture.push({ ...invalid.walls[0].furniture[0] });
  assert.throws(() => assertKitchenLayout(invalid), /Duplicate kitchen furniture ID/);
});

test('round-trips an empty or configured layout without creating stock', () => {
  const { layout } = fixture();
  assert.deepEqual(assertKitchenLayout(JSON.parse(JSON.stringify(layout))), layout);
  assert.deepEqual(projectKitchenInventory(createKitchenLayout(), groups).unassigned, groups);
});


test('snaps pointer movement without changing furniture identity or mapping', () => {
  const { layout, wallId, itemId } = fixture();
  const item = layout.walls[0].furniture[0];
  const changes = kitchenPointerChanges(item, 'move', 3.6, 1.4);
  const next = updateKitchenFurniture(layout, wallId, itemId, changes, categories);
  assert.deepEqual(next.walls[0].furniture[0], { ...item, x: 4, y: 1 });
  assert.equal(layout.walls[0].furniture[0].x, 0);
});

test('resizes around the original top-left corner and rejects invalid geometry', () => {
  const { layout, wallId, itemId, makeId } = fixture();
  const item = layout.walls[0].furniture[0];
  const next = updateKitchenFurniture(layout, wallId, itemId, kitchenPointerChanges(item, 'resize', 2, 1), categories);
  assert.deepEqual(next.walls[0].furniture[0], { ...item, width: 6, height: 4 });
  assert.throws(() => updateKitchenFurniture(layout, wallId, itemId, kitchenPointerChanges(item, 'resize', -4, 0), categories), /outside/);
  const withNeighbor = addKitchenFurniture(layout, wallId, { ...config, x: 4 }, categories, makeId);
  assert.throws(() => updateKitchenFurniture(withNeighbor, wallId, itemId, kitchenPointerChanges(item, 'move', 1, 0), categories), /overlaps/);
  assert.throws(() => updateKitchenFurniture(withNeighbor, wallId, itemId, kitchenPointerChanges(item, 'resize', 1, 0), categories), /overlaps/);
  assert.throws(() => kitchenPointerChanges(item, 'move', Infinity, 0), /Invalid pointer/);
});


test('finds a free position for a new cabinet without mutating the wall', () => {
  const { layout } = fixture();
  const wall = layout.walls[0];
  const before = structuredClone(wall);
  assert.deepEqual(findKitchenFurnitureSpace(wall, 4, 3), { x: 4, y: 0, width: 4, height: 3 });
  assert.deepEqual(wall, before);
});

test('uses a small free space and reports a completely occupied wall', () => {
  const wall = { width: 3, height: 2, furniture: [{ x: 0, y: 0, width: 2, height: 2 }] };
  assert.deepEqual(findKitchenFurnitureSpace(wall, 4, 3), { x: 2, y: 0, width: 1, height: 1 });
  assert.equal(findKitchenFurnitureSpace({ ...wall, furniture: [{ x: 0, y: 0, width: 3, height: 2 }] }, 4, 3), null);
});

test('counts search matches once per wall and across duplicate mappings', () => {
  const { layout, wallId, makeId } = fixture();
  const next = addKitchenFurniture(layout, wallId, { ...config, x: 4 }, categories, makeId);
  const both = addKitchenFurniture(next, next.walls[1].id, config, categories, makeId);
  const projection = projectKitchenInventory(both, groups, 'fictional');
  assert.deepEqual(projection.walls.map(wall => wall.matchCount), [1, 1]);
  assert.deepEqual(projection.walls[0].furniture.map(item => item.matchCount), [1, 1]);
  assert.equal(projection.matchCount, 2);
  assert.equal(projection.unassignedMatchCount, 1);
});

test('clears matches for empty queries and identifies unmatched or unmapped results', () => {
  const { layout } = fixture();
  for (const query of ['', '   ', 'unknown']) {
    const projection = projectKitchenInventory(layout, groups, query);
    assert.equal(projection.matchCount, 0);
    assert.equal(projection.unassignedMatchCount, 0);
    assert.deepEqual(projection.walls.map(wall => wall.matchCount), [0, 0]);
  }
  const unassigned = projectKitchenInventory(layout, groups, 'TEA');
  assert.equal(unassigned.matchCount, 1);
  assert.equal(unassigned.unassignedMatchCount, 1);
  assert.deepEqual(unassigned.walls.map(wall => wall.matchCount), [0, 0]);
});


test('preserves an unchanged missing location during edits but rejects a new missing mapping', () => {
  const { layout, wallId, itemId } = fixture();
  const next = updateKitchenFurniture(layout, wallId, itemId, {
    name: 'Renamed cabinet', x: 5, locationId: 'cat:a'
  }, []);
  assert.equal(next.walls[0].furniture[0].locationId, 'cat:a');
  assert.equal(next.walls[0].furniture[0].name, 'Renamed cabinet');
  assert.equal(next.walls[0].furniture[0].x, 5);
  assert.throws(() => updateKitchenFurniture(next, wallId, itemId, { locationId: 'cat:missing' }, []), /Unknown storage location/);
  const cleared = updateKitchenFurniture(next, wallId, itemId, { locationId: null }, []);
  assert.equal(cleared.walls[0].furniture[0].locationId, null);
  assert.throws(() => updateKitchenFurniture(next, wallId, itemId, { type: 'oven' }, []), /cannot store inventory/);
});
