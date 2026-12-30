import { legacyLocationId } from './legacyLocationSelection.js';

function kitchenWallsByLocation(kitchenLayout) {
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
  return wallsByLocation;
}

// Display-only projection. A wall rename or reassignment must never rewrite
// the canonical location name, location ID, stock, or historical movements.
export function withKitchenLocationNames(locations, kitchenLayout) {
  const wallsByLocation = kitchenWallsByLocation(kitchenLayout);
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

// Build groups from explicit saved assignments, not punctuation in user names.
export function groupKitchenLocationOptions(locations, kitchenLayout, otherLabel, locale = 'de') {
  const wallsByLocation = kitchenWallsByLocation(kitchenLayout);
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
  const compare = (a, b) => collator.compare(a, b) || a.localeCompare(b, locale);
  const groups = new Map();
  const other = { id: 'other', label: otherLabel, options: [] };
  for (const location of withKitchenLocationNames(locations, kitchenLayout)) {
    const walls = [...(wallsByLocation.get(location.id) ?? [])].sort(compare);
    if (!walls.length) {
      other.options.push(location);
      continue;
    }
    const id = JSON.stringify(walls);
    if (!groups.has(id)) groups.set(id, { id, label: walls.join(' / '), options: [] });
    groups.get(id).options.push(location);
  }
  const ordered = [...groups.values()].sort((a, b) => compare(a.label, b.label));
  if (other.options.length) ordered.push(other);
  for (const group of ordered) {
    group.options.sort((a, b) => compare(a.displayName ?? a.name, b.displayName ?? b.name) || a.id.localeCompare(b.id));
  }
  return ordered;
}

// Product selectors retain the canonical location for all business logic.
export function withKitchenStockLocationNames(stock, locations) {
  const byId = new Map(locations.map(location => [location.id, location]));
  return stock.map(item => {
    const location = byId.get(item.locationId ?? legacyLocationId(locations, item.location));
    return location?.displayName ? { ...item, displayLocation: location.displayName } : item;
  });
}
