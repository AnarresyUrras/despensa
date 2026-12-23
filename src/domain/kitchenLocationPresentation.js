import { legacyLocationId } from './legacyLocationSelection.js';

// Display-only projection. A wall rename or reassignment must never rewrite
// the canonical location name, location ID, stock, or historical movements.
export function withKitchenLocationNames(locations, kitchenLayout) {
  const wallsByLocation = new Map();
  for (const wall of kitchenLayout?.walls ?? []) {
    const name = wall.name.trim();
    if (!name) continue;
    for (const furniture of wall.furniture ?? []) {
      if (!furniture.locationId) continue;
      const names = wallsByLocation.get(furniture.locationId) ?? new Set();
      names.add(name);
      wallsByLocation.set(furniture.locationId, names);
    }
  }
  return locations.map(location => {
    const names = [...(wallsByLocation.get(location.id) ?? [])];
    if (!names.length) return location;
    const prefix = names.join(' / ');
    let base = location.name.trim();
    // Avoid duplicating an already-qualified custom name on a single wall.
    const prefixes = [' – ', ' › ', ' - '].map(separator => prefix + separator);
    let match;
    while ((match = prefixes.find(candidate => base.startsWith(candidate)))) {
      base = base.slice(match.length).trim();
    }
    return { ...location, displayName: base ? `${prefix} – ${base}` : prefix };
  });
}

// Product selectors retain the canonical location for all business logic.
export function withKitchenStockLocationNames(stock, locations) {
  const byId = new Map(locations.map(location => [location.id, location]));
  return stock.map(item => {
    const location = byId.get(item.locationId ?? legacyLocationId(locations, item.location));
    return location?.displayName ? { ...item, displayLocation: location.displayName } : item;
  });
}
