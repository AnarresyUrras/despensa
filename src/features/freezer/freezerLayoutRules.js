import { hasStockInFreezerBoxes, stockFreezerBox } from '../../domain/stockFreezerPlacement.js';
import { readMealLocations } from './mealLocationRules.js';

const MAX_DIMENSION = 10;
const MAX_COMPARTMENTS = 100;
const newId = () => crypto.randomUUID();
const key = ({ level, row, column }) => `${level}:${row}:${column}`;

function requiredName(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError('A freezer or compartment name is required');
  }
  return value.trim();
}

function dimensions({ levels, rows, columns }) {
  if ([levels, rows, columns].some(n =>
    !Number.isInteger(n) || n < 1 || n > MAX_DIMENSION
  ) || levels * rows * columns > MAX_COMPARTMENTS) {
    throw new RangeError('Invalid freezer dimensions');
  }
  return { levels, rows, columns };
}

export function hasOccupiedFreezerCompartment(meals, ids) {
  return meals.some(meal => meal.portions > 0 &&
    readMealLocations(meal).some(location => ids.has(location.box)));
}

function assertUnoccupied(compartments, meals, stock = []) {
  const ids = new Set(compartments.map(box => box.id));
  if (hasOccupiedFreezerCompartment(meals, ids) || hasStockInFreezerBoxes(stock, ids)) {
    throw new Error('An occupied compartment cannot be removed');
  }
}

function containsPosition(size, { level, row, column }) {
  return Number.isInteger(level) && level >= 0 && level < size.levels &&
    Number.isInteger(row) && row >= 0 && row < size.rows &&
    Number.isInteger(column) && column >= 0 && column < size.columns;
}

const defaultBoxName = number => `Box ${number}`;

function createCompartment(position, names, makeId, boxName = defaultBoxName) {
  let number = 1;
  while (names.has(boxName(number))) number++;
  const name = boxName(number);
  names.add(name);
  return { id: `freezer-box:${makeId()}`, name, ...position };
}

function buildCompartments(size, previous, meals, makeId, previousSize, stock, boxName) {
  const { levels, rows, columns } = size;
  const old = new Map(previous.map(box => [key(box), box]));
  const removed = previous.filter(box =>
    box.level >= levels || box.row >= rows || box.column >= columns
  );
  assertUnoccupied(removed, meals, stock);
  const names = new Set(previous.map(box => box.name));
  const boxes = [];
  for (let level = 0; level < levels; level++) {
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const position = { level, row, column };
        const existing = old.get(key(position));
        if (existing) {
          boxes.push({ ...existing });
          continue;
        }
        // Missing positions inside the old geometry are intentional gaps.
        // Only newly introduced coordinates receive default compartments.
        if (previousSize && containsPosition(previousSize, position)) continue;
        boxes.push(createCompartment(position, names, makeId, boxName));
      }
    }
  }
  return boxes;
}

export function createFreezerLayout(config, makeId = newId, boxName) {
  const name = requiredName(config.name);
  const size = dimensions(config);
  return {
    id: `freezer-layout:${makeId()}`, name, ...size, preferred: config.preferred === true,
    ...(config.initialFreezing === undefined ? {} : { initialFreezing: config.initialFreezing === true }),
    compartments: buildCompartments(size, [], [], makeId, undefined, [], boxName)
  };
}

export function updateFreezerLayout(layout, config, meals, makeId = newId, stock = [], boxName) {
  const name = requiredName(config.name);
  const size = dimensions(config);
  return {
    ...layout, name, ...size, preferred: config.preferred === undefined ? layout.preferred === true : config.preferred === true,
    ...(config.initialFreezing === undefined ? {} : { initialFreezing: config.initialFreezing === true }),
    compartments: buildCompartments(size, layout.compartments, meals, makeId, layout, stock, boxName)
  };
}

export function setFreezerCompartmentEnabled(layout, position, enabled, meals, makeId = newId, stock = [], boxName) {
  if (!position || !containsPosition(dimensions(layout), position)) {
    throw new RangeError('Invalid freezer compartment position');
  }
  if (typeof enabled !== 'boolean') throw new TypeError('Invalid compartment state');
  const { level, row, column } = position;
  const existing = layout.compartments.find(box => key(box) === key(position));
  if (enabled === Boolean(existing)) return layout;
  if (!enabled) {
    assertUnoccupied([existing], meals, stock);
    return { ...layout, compartments: layout.compartments.filter(box => box.id !== existing.id) };
  }
  // Re-enabling creates a new identity, never reviving an old recipe assignment.
  const names = new Set(layout.compartments.map(box => box.name));
  const compartment = createCompartment({ level, row, column }, names, makeId, boxName);
  return {
    ...layout,
    compartments: [...layout.compartments, compartment].sort((a, b) =>
      a.level - b.level || a.row - b.row || a.column - b.column)
  };
}

// Render the complete geometry even when only some positions contain boxes.
export function freezerLevelCells(layout, level) {
  const boxes = new Map(layout.compartments.map(box => [key(box), box]));
  return Array.from({ length: layout.rows * layout.columns }, (_, index) => {
    const position = { level, row: Math.floor(index / layout.columns), column: index % layout.columns };
    return { position, compartment: boxes.get(key(position)) ?? null };
  });
}

export function renameFreezerCompartment(layout, boxId, name) {
  const label = requiredName(name);
  if (!layout.compartments.some(box => box.id === boxId)) {
    throw new Error('Unknown freezer compartment');
  }
  return {
    ...layout,
    compartments: layout.compartments.map(box =>
      box.id === boxId ? { ...box, name: label } : box
    )
  };
}

export function removeFreezerLayout(layouts, layoutId, meals, stock = []) {
  const layout = layouts.find(item => item.id === layoutId);
  if (!layout) return layouts;
  assertUnoccupied(layout.compartments, meals, stock);
  return layouts.filter(item => item.id !== layoutId);
}

export function findFreezerCompartment(layouts, boxId) {
  if (!boxId) return null;
  for (const layout of layouts) {
    const compartment = layout.compartments.find(box => box.id === boxId);
    if (compartment) return { layout, compartment };
  }
  return null;
}

export function freezerLocationLabel(layouts, meal, formatAllocation = (location, count) =>
  `${location || 'Nicht zugeordnet'} (${count} P.)`) {
  const label = location => {
    const assignment = findFreezerCompartment(layouts, location.box);
    if (assignment) return `${assignment.layout.name} · ${assignment.compartment.name}`;
    return [location.location, location.box].filter(Boolean).join(' · ');
  };
  if (meal.portionLocations === undefined) return label(meal);
  return readMealLocations(meal).map(location =>
    formatAllocation(label(location), location.medium + location.small)).join(' / ');
}

// The existing box field carries a stable compartment ID for explicit assignments.
// Legacy free-text values are never guessed or matched by label.
export function groupFreezerMeals(layouts, meals, search = '', stock = []) {
  const query = search.trim().toLowerCase();
  const matches = meal => Boolean(query) && meal.name.toLowerCase().includes(query);
  const byBox = new Map();
  const freezers = layouts.map(layout => ({
    ...layout,
    compartments: layout.compartments.map(box => {
      const entry = { ...box, meals: [], medium: 0, small: 0, matches: false };
      byBox.set(box.id, entry);
      return entry;
    })
  }));
  const unassigned = [];
  for (const meal of meals) {
    if (!(meal.portions > 0)) continue;
    for (const location of readMealLocations(meal)) {
      // A tile is a location-specific projection, not a second recipe record.
      const tile = meal.portionLocations === undefined ? meal : {
        ...meal, location: location.location, box: location.box,
        portions: location.medium + location.small, small: location.small
      };
      if (tile !== meal) delete tile.portionLocations;
      const box = byBox.get(location.box);
      if (!box) {
        unassigned.push(tile);
        continue;
      }
      box.meals.push(tile);
      box.medium += location.medium;
      box.small += location.small;
      box.matches ||= matches(meal);
    }
  }
  for (const product of stock) {
    const box = byBox.get(product.freezerBoxId);
    if (!box) continue;
    (box.stock ??= []).push(product);
    box.matches ||= matches(product);
  }
  return { freezers, unassigned, unassignedMatches: unassigned.filter(matches) };
}

// A removed box may still be referenced by an empty recipe. Require an explicit
// new assignment (or clearing the old one) before adding food to that recipe.
export function hasUnavailableFreezerAssignment(previous, next) {
  const before = new Map((previous.freezerMeals ?? []).map(meal => [meal.id, meal]));
  const layouts = next.freezerLayouts ?? [];
  const beforeStock = new Map((previous.stock ?? []).map(item => [item.id, item]));
  if ((next.stock ?? []).some(item => item.freezerBoxId && !stockFreezerBox(layouts, item.freezerBoxId) &&
      (beforeStock.get(item.id)?.freezerBoxId !== item.freezerBoxId ||
       stockFreezerBox(previous.freezerLayouts ?? [], item.freezerBoxId)))) return true;
  return (next.freezerMeals ?? []).some(meal => {
    const old = before.get(meal.id);
    if (meal.portionLocations !== undefined) {
      return readMealLocations(meal).some(location => location.box.startsWith('freezer-box:') &&
        !findFreezerCompartment(layouts, location.box));
    }
    if (typeof meal.box !== 'string' || !meal.box.startsWith('freezer-box:')) return false;
    const changed = old?.box !== meal.box;
    const refilled = !(old?.portions > 0) && meal.portions > 0;
    return (changed || refilled) && !findFreezerCompartment(layouts, meal.box);
  });
}

// Prefer occupied levels only until the user explicitly selects a level.
export function defaultFreezerLevel(layout) {
  const occupied = layout.compartments.filter(box => box.meals.length > 0 || box.stock?.length > 0);
  return occupied.length ? Math.min(...occupied.map(box => box.level)) : 0;
}

// The preference is household-wide, not a separate flag per device.
// This helper operates on the same mutation as the layout save.
export function saveFreezerPreference(layouts, selected) {
  if (!selected.preferred && !selected.initialFreezing) return layouts;
  return layouts.map(layout => {
    if (layout.id === selected.id) return layout;
    const clearPreferred = selected.preferred && layout.preferred === true;
    const clearInitial = selected.initialFreezing && layout.initialFreezing === true;
    return clearPreferred || clearInitial ? {
      ...layout,
      ...(clearPreferred ? { preferred: false } : {}),
      ...(clearInitial ? { initialFreezing: false } : {})
    } : layout;
  });
}
