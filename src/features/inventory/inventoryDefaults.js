import { getStorageLocationLabel } from '../../domain/storageLocations.js';

const legacyDefaults = {
  'cat:schrank-1': ['Schrank 1', 'cabinet', 1],
  'cat:schrank-2': ['Schrank 2', 'cabinet', 2],
  'cat:kuehlschrank': ['Kühlschrank', 'refrigerator']
};

// Translate only built-in identities, never a user's custom name.
export function locationDisplayName(location, t) {
  if (Object.hasOwn(location, 'customName')) {
    return getStorageLocationLabel(location, (key, values) => t('inventory.location.' + key.split('.')[1], values));
  }
  const fallback = legacyDefaults[location.id];
  if (!fallback || location.name !== fallback[0]) return location.name;
  return t('inventory.location.' + fallback[1], { number: fallback[2] });
}

const units = {
  Packungen: 'packages', Dosen: 'cans', Gläser: 'jars', Beutel: 'bags', Stück: 'pieces', Kartons: 'cartons'
};
export function stockUnitLabel(unit, t) {
  return Object.hasOwn(units, unit) ? t('inventory.unit.' + units[unit]) : unit;
}
