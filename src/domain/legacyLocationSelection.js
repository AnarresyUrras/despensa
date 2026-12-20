// The current database still persists location labels. UI drafts and
// selectors use the existing location ID, never the translated label.
// This bridge is removed when the version-2 writer is activated.
const nonEmpty = value => typeof value === 'string' && value.trim().length > 0;

export function legacyLocationId(locations, name) {
  if (!nonEmpty(name)) return '';
  const matches = locations.filter(location => location.name === name);
  if (matches.length !== 1 || !nonEmpty(matches[0].id) ||
      locations.filter(location => location.id === matches[0].id).length !== 1) return '';
  return matches[0].id;
}

// Only an unset new selection receives the first location. A stale,
// explicitly selected ID must not redirect a purchase to another place.
export function effectiveLocationId(selectedId, locations) {
  return selectedId || locations[0]?.id || '';
}

export class InvalidLegacyLocationError extends RangeError {
  constructor() {
    super('Bitte einen eindeutigen, vorhandenen Lagerort auswählen.');
  }
}

export function legacyLocationName(locations, id) {
  const matches = nonEmpty(id) ? locations.filter(location => location.id === id) : [];
  if (matches.length !== 1 || !nonEmpty(matches[0].name) ||
      legacyLocationId(locations, matches[0].name) !== id) {
    throw new InvalidLegacyLocationError();
  }
  return matches[0].name;
}
