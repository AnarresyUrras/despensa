import { legacyLocationId } from './legacyLocationSelection.js';

// A display-only label shared by the plan, editor and Lagerort selectors.
// Never rewrite a saved name or derive identity from the label.
export function kitchenFurnitureName(wallName, furnitureName) {
  const prefix = wallName.trim();
  let name = furnitureName.trim();
  const prefixes = [' – ', ' › ', ' - '].map(separator => prefix + separator);
  let existing;
  while ((existing = prefixes.find(candidate => name.startsWith(candidate)))) {
    name = name.slice(existing.length).trim();
  }
  return name ? `${prefix} – ${name}` : prefix;
}

function kitchenReferencesByLocation(kitchenLayout) {
  const references = new Map();
  for (const wall of kitchenLayout?.walls ?? []) {
    const name = wall.name.trim();
    if (!name) continue;
    for (const furniture of wall.furniture ?? []) {
      if (!furniture.locationId) continue;
      const entry = references.get(furniture.locationId) ?? { walls: new Set(), labels: new Set() };
      entry.walls.add(name);
      if (typeof furniture.name === 'string' && furniture.name.trim()) {
        entry.labels.add(kitchenFurnitureName(name, furniture.name));
      }
      references.set(furniture.locationId, entry);
    }
  }
  return references;
}

// Display-only projection. A wall rename or reassignment must never rewrite
// the canonical location name, location ID, stock, or historical movements.
export function withKitchenLocationNames(locations, kitchenLayout) {
  const references = kitchenReferencesByLocation(kitchenLayout);
  const projected = locations.map(location => {
    const mapped = references.get(location.id);
    const names = [...(mapped?.walls ?? [])];
    if (!names.length) return location;
    // The plan is the source of the human-visible destination name. Keep the
    // saved location name as an alias for editing, not as the furniture label.
    if (mapped.labels.size) return { ...location, displayName: [...mapped.labels].join('; ') };
    // Legacy/incomplete projections may not have furniture labels.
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
  // Distinct storage locations can have identically named furniture. Include the
  // canonical alias only in that case, so the chooser remains unambiguous.
  const counts = new Map();
  for (const location of projected) {
    const label = location.displayName ?? location.name;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return projected.map(location => location.displayName && counts.get(location.displayName) > 1
    ? { ...location, displayName: `${location.displayName} · ${location.name}` }
    : location);
}

// Build groups from explicit saved assignments, not punctuation in user names.
export function groupKitchenLocationOptions(locations, kitchenLayout, otherLabel, locale = 'de') {
  const references = kitchenReferencesByLocation(kitchenLayout);
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
  const compare = (a, b) => collator.compare(a, b) || a.localeCompare(b, locale);
  const groups = new Map();
  const other = { id: 'other', label: otherLabel, options: [] };
  for (const location of withKitchenLocationNames(locations, kitchenLayout)) {
    const walls = [...(references.get(location.id)?.walls ?? [])].sort(compare);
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
