// Kitchen geometry is independent of stock records and their movement workflows.
// Coordinates are integer grid units, not CSS pixels.
export const KITCHEN_FURNITURE_TYPES = Object.freeze([
  'upper-cabinet', 'lower-cabinet', 'tall-cabinet', 'drawer', 'shelf',
  'refrigerator', 'oven', 'sink', 'window', 'hood', 'countertop', 'fruit-bowl', 'storage-object'
]);
export const KITCHEN_STORAGE_TYPES = Object.freeze([
  'upper-cabinet', 'lower-cabinet', 'tall-cabinet', 'drawer', 'shelf', 'refrigerator', 'fruit-bowl', 'storage-object'
]);
export const KITCHEN_OBJECT_TYPES = Object.freeze(['fruit-bowl', 'storage-object']);

const MAX_WALL_SIZE = 100;
const newId = () => crypto.randomUUID();
const requiredText = (value, label) => {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${label} is required`);
  return value.trim();
};
const positiveInteger = value => Number.isInteger(value) && value > 0;

export function kitchenRectanglesOverlap(a, b) {
  return a.x < b.x + b.width && b.x < a.x + a.width &&
    a.y < b.y + b.height && b.y < a.y + a.height;
}

// Validate rather than silently clamp or discard persisted geometry.
export function assertKitchenLayout(layout) {
  requiredText(layout.id, 'Layout ID');
  if (!Array.isArray(layout.walls)) throw new TypeError('Kitchen walls must be an array');
  if (layout.walls.length > 50) throw new RangeError('Too many kitchen walls');
  const wallIds = new Set();
  const furnitureIds = new Set();
  for (const wall of layout.walls) {
    requiredText(wall.id, 'Wall ID');
    requiredText(wall.name, 'Wall name');
    if (wallIds.has(wall.id)) throw new Error('Duplicate kitchen wall ID');
    wallIds.add(wall.id);
    if (![wall.width, wall.height].every(n => positiveInteger(n) && n <= MAX_WALL_SIZE)) {
      throw new RangeError('Invalid kitchen wall dimensions');
    }
    if (!Array.isArray(wall.furniture)) throw new TypeError('Kitchen furniture must be an array');
    if (wall.furniture.length > 200) throw new RangeError('Too many kitchen furniture elements');
    for (const [index, item] of wall.furniture.entries()) {
      requiredText(item.id, 'Furniture ID');
      requiredText(item.name, 'Furniture name');
      if (furnitureIds.has(item.id)) throw new Error('Duplicate kitchen furniture ID');
      furnitureIds.add(item.id);
      if (!KITCHEN_FURNITURE_TYPES.includes(item.type)) throw new TypeError('Invalid furniture type');
      if (typeof item.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(item.color)) {
        throw new TypeError('Invalid furniture color');
      }
      if (item.locationId !== null) {
        requiredText(item.locationId, 'Storage location ID');
        if (!KITCHEN_STORAGE_TYPES.includes(item.type)) throw new Error('Furniture cannot store inventory');
      }
      if (!Number.isInteger(item.x) || item.x < 0 || !Number.isInteger(item.y) || item.y < 0 ||
          !positiveInteger(item.width) || !positiveInteger(item.height) ||
          item.x + item.width > wall.width || item.y + item.height > wall.height) {
        throw new RangeError('Furniture is outside the kitchen wall');
      }
      if (wall.furniture.slice(0, index).some(other => kitchenRectanglesOverlap(item, other))) {
        throw new RangeError('Kitchen furniture overlaps');
      }
    }
  }
  return layout;
}

export function createKitchenLayout(makeId = newId) {
  return assertKitchenLayout({ id: `kitchen-layout:${makeId()}`, walls: [] });
}

export function addKitchenWall(layout, { name, width = 24, height = 12 }, makeId = newId) {
  return assertKitchenLayout({ ...layout, walls: [...layout.walls, {
    id: `kitchen-wall:${makeId()}`, name: requiredText(name, 'Wall name'), width, height, furniture: []
  }] });
}

function changeWall(layout, wallId, change) {
  if (!layout.walls.some(wall => wall.id === wallId)) throw new Error('Unknown kitchen wall');
  return assertKitchenLayout({ ...layout, walls: layout.walls.map(wall =>
    wall.id === wallId ? change(wall) : wall
  ) });
}

export function updateKitchenWall(layout, wallId, { name, width, height }) {
  return changeWall(layout, wallId, wall => ({ ...wall,
    name: name === undefined ? wall.name : requiredText(name, 'Wall name'),
    width: width ?? wall.width, height: height ?? wall.height
  }));
}

export function removeKitchenWall(layout, wallId) {
  if (!layout.walls.some(wall => wall.id === wallId)) throw new Error('Unknown kitchen wall');
  return assertKitchenLayout({ ...layout, walls: layout.walls.filter(wall => wall.id !== wallId) });
}

function readMapping(locationId, categories) {
  if (locationId === null) return null;
  if (!categories.some(category => category.id === locationId)) throw new Error('Unknown storage location');
  return locationId;
}

export function addKitchenFurniture(layout, wallId, config, categories, makeId = newId) {
  const { name, type, color = '#E3EDDF', x, y, width, height, locationId = null } = config;
  const item = { id: `kitchen-furniture:${makeId()}`, name: requiredText(name, 'Furniture name'),
    type, color, x, y, width, height, locationId: readMapping(locationId, categories) };
  return changeWall(layout, wallId, wall => ({ ...wall, furniture: [...wall.furniture, item] }));
}

export function updateKitchenFurniture(layout, wallId, itemId, changes, categories) {
  return changeWall(layout, wallId, wall => {
    if (!wall.furniture.some(item => item.id === itemId)) throw new Error('Unknown kitchen furniture');
    return { ...wall, furniture: wall.furniture.map(item => {
      if (item.id !== itemId) return item;
      // Explicitly whitelist editable fields; identities cannot change through editing.
      const updated = { ...item };
      for (const key of ['type', 'color', 'x', 'y', 'width', 'height']) {
        if (Object.hasOwn(changes, key)) updated[key] = changes[key];
      }
      if (Object.hasOwn(changes, 'name')) updated.name = requiredText(changes.name, 'Furniture name');
      // A deleted category may remain referenced by an existing cabinet.
      // Validate only a changed mapping; do not block unrelated edits.
      if (Object.hasOwn(changes, 'locationId') && changes.locationId !== item.locationId) {
        updated.locationId = readMapping(changes.locationId, categories);
      }
      return updated;
    }) };
  });
}

export function removeKitchenFurniture(layout, wallId, itemId) {
  return changeWall(layout, wallId, wall => {
    if (!wall.furniture.some(item => item.id === itemId)) throw new Error('Unknown kitchen furniture');
    return { ...wall, furniture: wall.furniture.filter(item => item.id !== itemId) };
  });
}

// Pantry stock still uses category names. Resolve the stable category ID through
// the existing category groups; never guess mappings from furniture labels.
export function projectKitchenInventory(layout, groups, search = '') {
  const query = search.trim().toLowerCase();
  const matches = item => Boolean(query) && item.name.toLowerCase().includes(query);
  const byId = new Map(groups.filter(group => !group.virtual).map(group => [group.cat.id, group]));
  const mapped = new Set();
  const walls = layout.walls.map(wall => {
    const matchingIds = new Set();
    const furniture = wall.furniture.map(item => {
      const group = byId.get(item.locationId);
      if (group) mapped.add(group.cat.id);
      const items = group?.items ?? [];
      const matched = items.filter(matches);
      for (const product of matched) matchingIds.add(product.id);
      return { ...item, location: group?.cat ?? null, items, matchCount: matched.length };
    });
    // Several cabinets may represent the same location; count its products once per wall.
    return { ...wall, furniture, matchCount: matchingIds.size };
  });
  const unassigned = groups.filter(group => group.virtual || !mapped.has(group.cat.id));
  const countMatches = source => new Set(source.flatMap(group => group.items.filter(matches).map(item => item.id))).size;
  return { walls, unassigned, matchCount: countMatches(groups), unassignedMatchCount: countMatches(unassigned) };
}

// Snap the pointer delta, not the pointer's absolute coordinate. Resizing keeps
// the top-left corner fixed; geometry validation decides whether to accept it.
export function kitchenPointerChanges(item, mode, deltaX, deltaY) {
  if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) throw new TypeError('Invalid pointer delta');
  const dx = Math.round(deltaX);
  const dy = Math.round(deltaY);
  if (mode === 'move') return { x: item.x + dx, y: item.y + dy };
  if (mode === 'resize') return { width: item.width + dx, height: item.height + dy };
  throw new TypeError('Invalid kitchen gesture mode');
}

// Place new furniture in available space so pointer users need not enter coordinates.
// A small fallback remains useful on a nearly full wall and can be resized later.
export function findKitchenFurnitureSpace(wall, width, height) {
  const sizes = [{ width: Math.min(width, wall.width), height: Math.min(height, wall.height) },
    { width: 1, height: 1 }];
  for (const size of sizes) {
    for (let y = 0; y <= wall.height - size.height; y++) {
      for (let x = 0; x <= wall.width - size.width; x++) {
        const candidate = { x, y, ...size };
        if (!wall.furniture.some(item => kitchenRectanglesOverlap(item, candidate))) return candidate;
      }
    }
  }
  return null;
}
