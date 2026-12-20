import { groupFreezerMeals } from './freezerLayoutRules.js';

// A column is a read-only projection of the current inventory, not a storage
// location or an additional recipe. Mutation handlers must use entry.meal.id
// and retain their existing whole-meal or explicit-location semantics.
function columnAxis(layout) {
  if (layout.levels > 1) return { coordinate: 'level', count: layout.levels, label: 'Ebene' };
  if (layout.rows > 1) return { coordinate: 'row', count: layout.rows, label: 'Reihe' };
  if (layout.columns > 1) return { coordinate: 'column', count: layout.columns, label: 'Spalte' };
  return { coordinate: 'level', count: 1, label: 'Ebene' };
}

function createColumn(id, name) {
  return { id, name, entries: new Map(), stock: [], portions: 0, small: 0 };
}

function addAllocation(column, tile, original, compartment = null) {
  let entry = column.entries.get(original.id);
  if (!entry) {
    entry = { meal: original, portions: 0, small: 0, locations: [] };
    column.entries.set(original.id, entry);
  }
  entry.portions += tile.portions;
  entry.small += tile.small ?? 0;
  if (tile.portions > 0) {
    entry.locations.push({ location: tile.location ?? '', box: tile.box ?? '',
      name: compartment?.name ?? null, medium: tile.portions - (tile.small ?? 0), small: tile.small ?? 0 });
  }
  column.portions += tile.portions;
  column.small += tile.small ?? 0;
}

function finishColumn(column, order) {
  return { ...column, entries: [...column.entries.values()].sort((a, b) =>
    order.get(a.meal.id) - order.get(b.meal.id)) };
}

// Pass the already filtered/sorted mealsView. Keep real allocation quantities
// intact, use stable compartment IDs, and never infer assignments from names.
export function projectFreezerInventory(layouts, meals, stock = []) {
  const originals = new Map(meals.map(meal => [meal.id, meal]));
  const order = new Map(meals.map((meal, index) => [meal.id, index]));
  const grouped = groupFreezerMeals(layouts, meals, '', stock);
  const assignedStock = new Set();
  const freezers = grouped.freezers.map(layout => {
    const axis = columnAxis(layout);
    const columns = Array.from({ length: axis.count }, (_, index) => createColumn(
      `${layout.id}:${axis.coordinate}:${index}`, `${axis.label} ${index + 1}`
    ));
    for (const compartment of layout.compartments) {
      const column = columns[compartment[axis.coordinate]];
      for (const tile of compartment.meals) {
        addAllocation(column, tile, originals.get(tile.id), compartment);
      }
      for (const product of compartment.stock ?? []) {
        assignedStock.add(product.id);
        column.stock.push({ product, boxName: compartment.name });
      }
    }
    return { id: layout.id, name: layout.name, preferred: layout.preferred === true,
      compartmentCount: layout.compartments.length, axis: axis.coordinate,
      portions: columns.reduce((total, column) => total + column.portions, 0),
      small: columns.reduce((total, column) => total + column.small, 0),
      stockCount: columns.reduce((total, column) => total + column.stock.length, 0),
      columns: columns.map(column => finishColumn(column, order)) };
  });
  const unassigned = createColumn('unassigned', 'Nicht zugeordnet');
  for (const tile of grouped.unassigned) addAllocation(unassigned, tile, originals.get(tile.id));
  // Do not hide stock if an old local snapshot temporarily lacks its box.
  for (const product of stock) if (product.freezerBoxId && !assignedStock.has(product.id)) {
    unassigned.stock.push({ product, boxName: '' });
  }
  // Empty recipes are still available for recooking and editing, but they do
  // not occupy any physical compartment, even if they retain its old ID.
  const empty = createColumn('empty', 'Leere Gerichte');
  for (const meal of meals) {
    if (meal.portions === 0) addAllocation(empty, meal, meal);
  }
  return { freezers, unassigned: finishColumn(unassigned, order), empty: finishColumn(empty, order) };
}

// A location filter selects presentation groups, never modifies recipe totals
// or the allocator. A removed freezer returns the view to all locations.
export function resolveFreezerInventoryLocation(layouts, value) {
  if (['all', 'unassigned', 'empty'].includes(value)) return value;
  return layouts.some(layout => `freezer:${layout.id}` === value) ? value : 'all';
}

export function filterFreezerInventory(projection, value = 'all') {
  const location = resolveFreezerInventoryLocation(projection.freezers, value);
  return {
    freezers: projection.freezers.filter(freezer => location === 'all' || location === `freezer:${freezer.id}`),
    loose: [projection.unassigned, projection.empty].filter(column =>
      (location === 'all' || location === column.id) && (column.entries.length > 0 || column.stock.length > 0))
  };
}
