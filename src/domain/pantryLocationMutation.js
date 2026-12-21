import { isNormalizedLocationId } from './normalizedManualStock.js';
import { canRenamePantryLocation } from './pantryLocationRename.js';

const isTrimmedName = name => typeof name === 'string' && name.trim() !== '' && name === name.trim();

export function isPantryLocationMutation(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  const keys = Object.keys(payload);
  if (payload.mode === 'create') {
    return keys.length === 2 && keys.includes('name') && isTrimmedName(payload.name);
  }
  return payload.mode === 'delete' && keys.length === 3 && keys.includes('locationId') &&
    keys.includes('expectedName') && isNormalizedLocationId(payload.locationId) &&
    typeof payload.expectedName === 'string' && payload.expectedName.trim() !== '';
}

export function pantryLocationDeleteError(data, location) {
  if (!canRenamePantryLocation(location)) return 'inventory.location.renameReserved';
  if (data.stock.some(row => row.locationId === location.id) ||
      [...data.categories, ...data.products].some(row => row.defaultLocationId === location.id) ||
      data.kitchenLayouts.some(layout => layout.walls.some(wall =>
        wall.furniture.some(item => item.locationId === location.id)))) {
    return 'inventory.location.deleteInUse';
  }
  return null;
}
