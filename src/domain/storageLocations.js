import { LEGACY_STORAGE_NAME_ALIASES, LOC_FREEZER } from '../constants/locations.js';
import { translateStorageLocationGerman } from '../constants/storageLocationLabels.js';
import { collectLegacyRecordIds, deriveMigrationId } from './migrationIdentity.js';

// Keep legacy IDs only at the compatibility boundary. These three canonical
// IDs are derived using deriveMigrationId('loc', 'cat', legacyId).
const builtInLocations = [
  { legacyId: 'cat:schrank-1', id: 'loc-b5c7a598-6fe5-88ec-8f08-b3f004c578be', type: 'cabinet', number: 1, customName: null },
  { legacyId: 'cat:schrank-2', id: 'loc-427dc435-24ee-8a6c-af78-79ebf3fa0653', type: 'cabinet', number: 2, customName: null },
  { legacyId: 'cat:kuehlschrank', id: 'loc-87124b87-8b96-8ae9-87aa-d00b311b61f3', type: 'refrigerator', customName: null }
];

const isNonEmptyString = value => typeof value === 'string' && value.trim().length > 0;
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const locationIdPattern = /^loc-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

export function createDefaultStorageLocations() {
  return builtInLocations.map(({ legacyId: _legacyId, ...location }) => location);
}

export function createLegacyStorageCategories() {
  return builtInLocations.map(({ legacyId, ...location }) => ({
    id: legacyId, name: getStorageLocationLabel(location)
  }));
}

function assertLocation(location) {
  if (
    !isRecord(location) ||
    typeof location.id !== 'string' || !locationIdPattern.test(location.id) ||
    (location.customName !== null && !isNonEmptyString(location.customName))
  ) {
    throw new TypeError('Invalid storage location');
  }
  switch (location.type) {
    case 'cabinet':
      if (!Number.isSafeInteger(location.number) || location.number < 1) {
        throw new TypeError('Invalid cabinet number');
      }
      break;
    case 'refrigerator':
      break;
    case 'custom':
      if (!isNonEmptyString(location.customName)) {
        throw new TypeError('Custom storage location requires a name');
      }
      break;
    default:
      throw new TypeError('Unknown storage location type');
  }
}

// User-defined names are data, not translation keys. A future i18n provider
// can supply a translator without changing stored location records.
export function getStorageLocationLabel(location, translate = translateStorageLocationGerman) {
  assertLocation(location);
  if (location.customName !== null) return location.customName;
  if (location.type === 'cabinet') {
    return translate('locations.cabinet', { number: location.number });
  }
  return translate('locations.refrigerator', {});
}

async function convertLegacyLocation(record) {
  if (!isNonEmptyString(record.name)) throw new TypeError('Invalid legacy location name');
  const builtIn = builtInLocations.find(location => location.legacyId === record.id);
  if (!builtIn) {
    return { id: await deriveMigrationId('loc', 'cat', record.id), type: 'custom', customName: record.name };
  }
  const { legacyId: _legacyId, ...location } = builtIn;
  // Match historical defaults only by their legacy identity and exact old label.
  const customName = record.name === getStorageLocationLabel(location) ? null : record.name;
  return { ...location, customName };
}

function resolveName(legacyName, byLegacyId, legacyLocations) {
  if (legacyName === null || legacyName === undefined ||
      (typeof legacyName === 'string' && !legacyName.trim())) {
    return { reason: 'missing-name', candidateIds: [] };
  }
  if (typeof legacyName !== 'string') return { reason: 'invalid-name', candidateIds: [] };

  // Resolve only exact persisted names and explicitly known historical aliases.
  // If both an alias and a custom name are present, the old data is ambiguous.
  const alias = Object.hasOwn(LEGACY_STORAGE_NAME_ALIASES, legacyName)
    ? LEGACY_STORAGE_NAME_ALIASES[legacyName] : null;
  const candidateIds = legacyLocations
    .filter(location => location.name === legacyName || location.name === alias)
    .map(location => byLegacyId.get(location.id));
  if (candidateIds.length === 1) return { locationId: candidateIds[0] };
  return {
    reason: candidateIds.length ? 'ambiguous-name' : 'unknown-name',
    candidateIds
  };
}

function resolveReference(record, nameKey, idKey, byId, byLegacyId, legacyLocations) {
  const existingId = record[idKey];
  if (existingId === undefined || existingId === null) {
    return resolveName(record[nameKey], byLegacyId, legacyLocations);
  }
  if (!isNonEmptyString(existingId)) return { reason: 'invalid-id', candidateIds: [] };
  const mapped = byLegacyId.get(existingId) ?? (byId.has(existingId) ? existingId : null);
  if (!mapped) return { reason: 'unknown-id', candidateIds: [] };

  // An explicit valid ID survives a rename, including a stale label that no
  // longer resolves anywhere. It must not silently override an independently
  // resolvable conflicting or ambiguous reference.
  const name = resolveName(record[nameKey], byLegacyId, legacyLocations);
  if (name.locationId && name.locationId !== mapped) {
    return { reason: 'conflicting-location-reference', candidateIds: [name.locationId] };
  }
  if (name.reason === 'invalid-name' || name.reason === 'ambiguous-name') return name;
  return { locationId: mapped };
}

// Read-only preflight for a *complete, household-scoped* legacy snapshot.
// It does not alter persisted kinds, quantity records, history, layout or outbox.
// Incomplete and ambiguous migrations require an explicit resolution later.
export async function planStorageLocationMigration(snapshot) {
  const legacyIds = collectLegacyRecordIds(snapshot);
  const locations = await Promise.all(snapshot.categories.map(convertLegacyLocation));
  const locationMappings = snapshot.categories.map((record, index) => ({
    legacyId: record.id, locationId: locations[index].id
  }));
  const byId = new Map(locations.map(location => [location.id, location]));
  if (byId.size !== locations.length ||
      [...legacyIds].some(id => byId.has(id))) {
    throw new TypeError('Migrated storage location ID collision');
  }
  const byLegacyId = new Map(locationMappings.map(mapping => [mapping.legacyId, mapping.locationId]));
  const unresolved = [];
  const recoveredByName = new Map();
  // Older households may have stock but no persisted category definitions.
  // Recover exact labels only; never guess an explicit ID or merge aliases.
  {
    const implicitFrozenStorage = !snapshot.categories.some(record => record.name === LOC_FREEZER);
    const names = [...new Set(snapshot.stock
      .filter(record => record.locationId == null && isNonEmptyString(record.location) &&
        (snapshot.categories.length === 0 ||
          (implicitFrozenStorage && record.location === LOC_FREEZER && /^freezer-box:.+$/u.test(record.freezerBoxId ?? ''))))
      .map(record => record.location))].sort();
    for (const name of names) {
      const id = await deriveMigrationId('loc', 'recovered-stock-name', name);
      if (legacyIds.has(id) || byId.has(id)) {
        throw new TypeError('Recovered storage location ID collision');
      }
      const location = { id, type: 'custom', customName: name };
      locations.push(location);
      byId.set(id, location);
      recoveredByName.set(name, id);
    }
  }

  function planBindings(records, kind, nameKey, idKey) {
    const bindings = [];
    for (const record of records) {
      const result = resolveReference(record, nameKey, idKey, byId, byLegacyId, snapshot.categories);
      const recovered = kind === 'stock' && record[idKey] == null && result.reason === 'unknown-name'
        ? recoveredByName.get(record[nameKey]) : undefined;
      if (result.locationId || recovered) {
        bindings.push({ id: record.id, [idKey]: result.locationId ?? recovered });
      } else {
        unresolved.push({
          kind, id: record.id, field: idKey,
          legacyName: typeof record[nameKey] === 'string' ? record[nameKey] : null,
          existingId: typeof record[idKey] === 'string' ? record[idKey] : null,
          reason: result.reason, candidateIds: result.candidateIds
        });
      }
    }
    return bindings;
  }

  const furnitureBindings = [];
  for (const layout of snapshot.kitchenLayouts ?? []) {
    for (const wall of layout.walls) {
      for (const furniture of wall.furniture) {
        if (furniture.locationId === null || furniture.locationId === undefined) continue;
        const id = byLegacyId.get(furniture.locationId) ??
          (byId.has(furniture.locationId) ? furniture.locationId : null);
        if (id) {
          furnitureBindings.push({ layoutId: layout.id, wallId: wall.id, id: furniture.id, locationId: id });
        } else {
          unresolved.push({ kind: 'furniture', id: furniture.id, field: 'locationId',
            legacyName: null, existingId: furniture.locationId, reason: 'unknown-id', candidateIds: [] });
        }
      }
    }
  }

  return {
    locations, locationMappings, furnitureBindings,
    stockBindings: planBindings(snapshot.stock, 'stock', 'location', 'locationId'),
    catalogBindings: planBindings(snapshot.catalog, 'catalog', 'defaultLocation', 'defaultLocationId'),
    unresolved
  };
}
