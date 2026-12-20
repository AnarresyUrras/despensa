import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createFreezerLayout, setFreezerCompartmentEnabled } from '../../src/features/freezer/freezerLayoutRules.js';
import { filterFreezerInventory, projectFreezerInventory, resolveFreezerInventoryLocation } from '../../src/features/freezer/freezerInventoryProjection.js';

function freezer(name, levels, rows, columns) {
  let next = 0;
  return createFreezerLayout({ name, levels, rows, columns }, () => `${name}-${++next}`);
}
const meal = (id, box, portions = 3, small = 1) => ({ id, name: `Fictional ${id}`, location: 'Old name', box, portions, small });
const sum = view => view.freezers.reduce((total, freezer) => total + freezer.portions, 0) + view.unassigned.portions;

test('projects configured levels, rows and columns, including empty physical groups', () => {
  const layouts = [freezer('Levels', 3, 2, 1), freezer('Rows', 1, 3, 1), freezer('Columns', 1, 1, 2), freezer('Single', 1, 1, 1)];
  const view = projectFreezerInventory(layouts, []);
  assert.deepEqual(view.freezers.map(f => f.axis), ['level', 'row', 'column', 'level']);
  assert.deepEqual(view.freezers.map(f => f.columns.map(c => c.name)), [
    ['Ebene 1', 'Ebene 2', 'Ebene 3'], ['Reihe 1', 'Reihe 2', 'Reihe 3'], ['Spalte 1', 'Spalte 2'], ['Ebene 1']
  ]);
  assert.equal(sum(view), 0);
  assert.ok(view.freezers.every(f => f.columns.every(c => c.entries.length === 0)));
});

test('aggregates split portions inside a level and keeps cross-level allocations separate', () => {
  const layout = freezer('A', 2, 2, 1);
  const [a, b, c] = layout.compartments;
  const original = { ...meal('soup', a.id, 9, 3), portionLocations: [
    { location: 'Old name', box: a.id, medium: 2, small: 1 },
    { location: 'Old name', box: b.id, medium: 3, small: 1 },
    { location: 'Old name', box: c.id, medium: 1, small: 1 }
  ] };
  const before = structuredClone({ layout, original });
  const view = projectFreezerInventory([layout], [original]);
  const [first, second] = view.freezers[0].columns;
  assert.equal(first.entries.length, 1);
  assert.equal(first.entries[0].meal, original);
  assert.equal(first.entries[0].portions, 7);
  assert.equal(first.entries[0].small, 2);
  assert.deepEqual(first.entries[0].locations.map(l => l.box), [a.id, b.id]);
  assert.equal(second.entries[0].portions, 2);
  assert.equal(second.entries[0].small, 1);
  assert.equal(sum(view), 9);
  assert.deepEqual({ layout, original }, before);
});

test('separates allocations in multiple freezers and unknown or legacy locations', () => {
  const a = freezer('A', 1, 1, 1);
  const b = freezer('B', 1, 1, 1);
  const original = { ...meal('split', a.compartments[0].id, 8, 2), portionLocations: [
    { location: 'Old name', box: a.compartments[0].id, medium: 2, small: 0 },
    { location: 'Old name', box: b.compartments[0].id, medium: 1, small: 1 },
    { location: 'A', box: 'Box 1', medium: 2, small: 0 },
    { location: 'B', box: 'freezer-box:removed', medium: 1, small: 1 }
  ] };
  const view = projectFreezerInventory([a, b], [original]);
  assert.deepEqual(view.freezers.map(f => f.portions), [2, 2]);
  assert.equal(view.unassigned.portions, 4);
  assert.equal(view.unassigned.entries.length, 1);
  assert.deepEqual(view.unassigned.entries[0].locations.map(l => l.box), ['Box 1', 'freezer-box:removed']);
  assert.equal(sum(view), 8);
});

test('keeps empty recipes available and never counts them as occupied boxes', () => {
  const layout = freezer('A', 1, 1, 1);
  const empty = meal('empty', layout.compartments[0].id, 0, 0);
  const view = projectFreezerInventory([layout], [empty]);
  assert.equal(view.empty.entries[0].meal, empty);
  assert.deepEqual(view.empty.entries[0].locations, []);
  assert.equal(view.freezers[0].columns[0].entries.length, 0);
  assert.equal(view.unassigned.entries.length, 0);
  assert.equal(sum(view), 0);
});

test('uses stable compartment IDs after renames, respects gaps and retains input order', () => {
  let layout = freezer('A', 1, 2, 2);
  layout = setFreezerCompartmentEnabled(layout, { level: 0, row: 1, column: 1 }, false, []);
  layout = { ...layout, name: 'Renamed', compartments: layout.compartments.map(box => ({ ...box, name: `New ${box.name}` })) };
  const first = meal('first', layout.compartments[1].id, 3, 0);
  const second = meal('second', layout.compartments[0].id, 2, 1);
  const view = projectFreezerInventory([layout], [first, second]);
  assert.equal(view.freezers[0].name, 'Renamed');
  assert.equal(view.freezers[0].compartmentCount, 3);
  assert.deepEqual(view.freezers[0].columns[0].entries.map(e => e.meal.id), ['first', 'second']);
  assert.equal(view.freezers[0].columns[0].entries[0].locations[0].name, layout.compartments[1].name);
  assert.equal(view.freezers[0].columns[1].entries.length, 0);
  assert.equal(projectFreezerInventory([layout], [second]).freezers[0].portions, 2);
});

test('retains all food and empty recipes when no freezer is configured', () => {
  const original = meal('legacy', 'Box 1', 4, 2);
  const empty = meal('empty', '', 0, 0);
  const view = projectFreezerInventory([], [original, empty]);
  assert.deepEqual(view.freezers, []);
  assert.equal(view.unassigned.entries[0].meal, original);
  assert.equal(view.unassigned.portions, 4);
  assert.equal(view.empty.entries[0].meal, empty);
});


test('filters freezer groups without rewriting split allocations or the original meal', () => {
  const a = freezer('A', 1, 1, 1);
  const b = freezer('B', 1, 1, 1);
  const original = { ...meal('split', a.compartments[0].id, 8, 2), portionLocations: [
    { location: 'Old name', box: a.compartments[0].id, medium: 4, small: 1 },
    { location: 'Old name', box: b.compartments[0].id, medium: 2, small: 1 }
  ] };
  const projection = projectFreezerInventory([a, b], [original]);
  const before = structuredClone(projection);
  const visible = filterFreezerInventory(projection, `freezer:${b.id}`);
  assert.deepEqual(visible.freezers.map(f => f.id), [b.id]);
  assert.equal(visible.freezers[0].portions, 3);
  assert.equal(visible.freezers[0].columns[0].entries[0].meal, original);
  assert.deepEqual(visible.loose, []);
  assert.deepEqual(projection, before);
});

test('keeps unassigned and empty groups individually selectable and falls back for removed freezers', () => {
  const layout = freezer('A', 1, 1, 1);
  const projection = projectFreezerInventory([layout], [meal('legacy', 'Box 1'), meal('empty', '', 0, 0)]);
  assert.deepEqual(filterFreezerInventory(projection, 'unassigned').loose.map(c => c.id), ['unassigned']);
  assert.deepEqual(filterFreezerInventory(projection, 'empty').loose.map(c => c.id), ['empty']);
  assert.deepEqual(filterFreezerInventory(projection, 'empty').freezers, []);
  assert.equal(resolveFreezerInventoryLocation([layout], 'freezer:removed'), 'all');
  assert.deepEqual(filterFreezerInventory(projection, 'freezer:removed'), filterFreezerInventory(projection));
});


test('puts frozen stock in its stable box without turning it into meal portions', () => {
  const layout = freezer('A', 2, 1, 1);
  const [first, second] = layout.compartments;
  const item = { id: 'measured', name: 'Fictional beans', freezerBoxId: second.id, closed: 1, packSize: 700, packUnit: 'g' };
  const stale = { ...item, id: 'unassigned-stock', freezerBoxId: 'freezer-box:removed' };
  const view = projectFreezerInventory([layout], [meal('soup', first.id, 20, 0)], [item, stale]);
  assert.deepEqual(view.freezers[0].columns[1].stock, [{ product: item, boxName: second.name }]);
  assert.equal(view.freezers[0].columns[1].portions, 0);
  assert.equal(view.freezers[0].stockCount, 1);
  assert.deepEqual(view.unassigned.stock, [{ product: stale, boxName: '' }]);
  assert.equal(filterFreezerInventory(view, 'unassigned').loose.length, 1);
  assert.equal(sum(view), 20);
});
