import { LEGACY_STORAGE_NAME_ALIASES, LOC_FREEZER } from '../constants/locations.js';
import { normName } from '../utils/names.js';
import { legacyLocationId } from './legacyLocationSelection.js';
import { STOCK_FREEZER_OPTION } from './stockFreezerPlacement.js';

// The freezer marker is still used by both writers to resolve the TK shortcut.
export const isReservedPantryLocationName = name => normName(name) === normName(LOC_FREEZER);
const legacyAliases = new Set([...Object.keys(LEGACY_STORAGE_NAME_ALIASES),
  'paquetes', 'latas', 'tarros', 'bolsas', 'unidades', 'cajas', 'ud']);

export function canRenamePantryLocation(location) {
  return Boolean(location?.id && !['_other', STOCK_FREEZER_OPTION].includes(location.id) && !isReservedPantryLocationName(location.name));
}

export function isLocationRenamePayload(payload) {
  return Boolean(payload && typeof payload === 'object' && !Array.isArray(payload) &&
    Object.keys(payload).length === 3 && ['locationId', 'expectedName', 'name'].every(key =>
      typeof payload[key] === 'string' && payload[key].trim()) && payload.name === payload.name.trim());
}

// Return a stable translation key. The server independently checks these rules.
export function locationRenameError(locations, request, { legacy = false } = {}) {
  const { locationId, expectedName, name } = request;
  if (!name.trim()) return 'inventory.location.renameBlank';
  const location = locations.find(entry => entry.id === locationId);
  if (!location || location.name !== expectedName ||
      (legacy && legacyLocationId(locations, expectedName) !== locationId)) {
    return 'inventory.location.renameChanged';
  }
  if (!canRenamePantryLocation(location) || isReservedPantryLocationName(name) || (legacy && legacyAliases.has(name))) {
    return 'inventory.location.renameReserved';
  }
  if (locations.some(entry => entry.id !== locationId && normName(entry.name) === normName(name))) {
    return 'inventory.actions.duplicateLocation';
  }
  return null;
}

// Only the live v1 name references need updating; historical movements and
// freezer meals are independent of the pantry location identity.
export function renameLegacyPantryLocation(data, request) {
  if (locationRenameError(data.categories, request, { legacy: true })) return false;
  const { locationId, expectedName, name } = request;
  if (name === expectedName) return true;
  if (data.stock.some(item => item.location === name) || data.catalog.some(item => item.defaultLocation === name)) {
    // Do not silently adopt previously orphaned stock or product defaults.
    return false;
  }
  const category = data.categories.find(location => location.id === locationId);
  category.name = name;
  delete category.autoKitchen;
  for (const item of data.stock) if (item.location === expectedName) item.location = name;
  for (const item of data.catalog) if (item.defaultLocation === expectedName) item.defaultLocation = name;
  return true;
}
