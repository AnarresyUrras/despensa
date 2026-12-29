import { KITCHEN_STORAGE_TYPES } from './kitchenLayoutRules.js';
import { kitchenFurnitureName } from './kitchenPresentation.js';

// The submitted layout is immutable. New IDs are allocated once, before the
// durable operation is queued; retries must reuse the exact same request.
const itemsOf = layout => (layout?.walls ?? []).flatMap(wall =>
  wall.furniture.map(item => ({ wall, item })));
const itemMap = layout => new Map(itemsOf(layout).map(({ item }) => [item.id, item]));

export function newKitchenLocationItems(expected, next) {
  const previous = itemMap(expected);
  return itemsOf(next).filter(({ item }) => !previous.has(item.id) &&
    item.locationId === null && KITCHEN_STORAGE_TYPES.includes(item.type));
}

export function replacedKitchenLocations(expected, next) {
  const previous = itemMap(expected);
  return itemsOf(next).flatMap(({ item }) => {
    const old = previous.get(item.id)?.locationId;
    return old && item.locationId && old !== item.locationId ? [{ itemId: item.id, locationId: old }] : [];
  });
}

export function kitchenAutoLocationRequest(expected, next, uuid = () => crypto.randomUUID()) {
  return { expected: expected ?? null, next,
    autoLocations: newKitchenLocationItems(expected, next).map(({ item }) => ({
      itemId: item.id, locationId: 'loc-' + uuid()
    })) };
}

const key = name => name.trim().toLowerCase();
const allValues = (value, wanted) => {
  if (typeof value === 'string') return wanted.has(value);
  return value !== null && typeof value === 'object' &&
    Object.values(value).some(entry => allValues(entry, wanted));
};

// Once any other object or inventory/history record uses an automatic
// location, permanently retire its local cleanup marker. Demo history is
// bounded, so merely checking current records at deletion time is not enough.
function usedLocalLocation(data, location) {
  const refs = new Set([location.id, location.name]);
  return (data.categories ?? []).some(other => other.id !== location.id && allValues(other, refs)) ||
    (data.kitchenLayouts ?? []).some(layout => itemsOf(layout).some(({ item }) =>
      item.id !== location.autoKitchen.itemId && allValues(item, refs))) ||
    Object.entries(data).some(([field, value]) => field !== 'categories' && field !== 'kitchenLayouts' && allValues(value, refs));
}
export function retireLocalKitchenProvenance(previous, next) {
  let changed = false;
  const categories = (next.categories ?? []).map(location => {
    if (!location.autoKitchen || (location.autoKitchen.name === location.name &&
      !usedLocalLocation(previous, location) && !usedLocalLocation(next, location))) return location;
    changed = true;
    const retained = { ...location };
    delete retained.autoKitchen;
    return retained;
  });
  return changed ? { ...next, categories } : next;
}

// Local demo only. Cloud v2 uses the SQL operation and server provenance;
// the legacy connected writer intentionally retains its existing contract.
export function applyLocalKitchenAutoLocations(data, expected, next, uuid = () => crypto.randomUUID()) {
  const categories = data.categories.map(location => ({ ...location }));
  const old = itemsOf(expected);
  const oldIds = new Set(old.map(({ item }) => item.id));
  const result = structuredClone(next);
  const names = new Set(categories.map(location => key(location.name)));
  for (const { wall, item } of itemsOf(result)) {
    if (oldIds.has(item.id) || item.locationId !== null || !KITCHEN_STORAGE_TYPES.includes(item.type)) continue;
    const base = kitchenFurnitureName(wall.name, item.name);
    let name = base;
    for (let suffix = 2; names.has(key(name)); suffix++) name = base + ' (' + suffix + ')';
    names.add(key(name));
    const locationId = 'loc-' + uuid();
    if (categories.some(location => location.id === locationId)) throw new Error('Duplicate kitchen location ID');
    // Keep provenance in the demo category only, never in normalized data.
    categories.push({ id: locationId, name, autoKitchen: { itemId: item.id, name } });
    item.locationId = locationId;
  }
  const replacements = replacedKitchenLocations(expected, result);
  const remaining = categories.filter(location => {
    if (!location.autoKitchen || location.autoKitchen.name !== location.name ||
        !replacements.some(entry => entry.itemId === location.autoKitchen.itemId && entry.locationId === location.id)) return true;
    const refs = new Set([location.id, location.name]);
    // Scan all other records, including historical or nested references.
    return allValues(result, refs) || usedLocalLocation(data, location) ||
      categories.some(other => other !== location && allValues(other, refs));
  });
  return { ...data, categories: remaining, kitchenLayouts: [result] };
}
