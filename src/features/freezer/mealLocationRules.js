// A meal keeps a single recipe and total. Only split meals need explicit
// portionLocations; single-location and empty recipes retain their old shape.
const count = value => {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError('Invalid portion count');
  }
  return value;
};

function address(value) {
  const location = value.location ?? '';
  const box = value.box ?? '';
  if (typeof location !== 'string' || typeof box !== 'string') {
    throw new TypeError('Invalid storage location');
  }
  return { location, box };
}

// Structured compartment IDs survive renames. Legacy locations must match
// both original text fields; no implicit reassignment by name is allowed.
export function mealLocationKey(value) {
  const { location, box } = address(value);
  return box.startsWith('freezer-box:')
    ? JSON.stringify(['compartment', box])
    : JSON.stringify(['legacy', location, box]);
}

export function readMealLocations(meal) {
  const portions = count(meal.portions);
  const small = count(meal.small ?? 0);
  if (small > portions) throw new RangeError('Invalid small portion count');
  if (meal.portionLocations === undefined) {
    return portions ? [{ ...address(meal), medium: portions - small, small }] : [];
  }
  if (!Array.isArray(meal.portionLocations) || meal.portionLocations.length < 2) {
    throw new TypeError('Invalid split meal locations');
  }
  const seen = new Set();
  let total = 0;
  let totalSmall = 0;
  const locations = meal.portionLocations.map(entry => {
    const result = { ...address(entry), medium: count(entry.medium), small: count(entry.small) };
    const key = mealLocationKey(result);
    if (seen.has(key) || result.medium + result.small === 0) {
      throw new Error('Duplicate or empty meal location');
    }
    seen.add(key);
    total += result.medium + result.small;
    totalSmall += result.small;
    return result;
  });
  if (total !== portions || totalSmall !== small ||
      mealLocationKey(locations[0]) !== mealLocationKey(meal)) {
    throw new Error('Meal location totals or primary location do not match');
  }
  return locations;
}

function withMealLocations(meal, locations) {
  const active = locations.filter(entry => entry.medium + entry.small > 0);
  const portions = count(active.reduce((sum, entry) => sum + entry.medium + entry.small, 0));
  const small = count(active.reduce((sum, entry) => sum + entry.small, 0));
  const result = { ...meal, ...address(active[0] ?? meal), portions, small };
  delete result.portionLocations;
  if (active.length > 1) result.portionLocations = active.map(entry => ({ ...entry }));
  // Validate the canonical representation before returning any result.
  readMealLocations(result);
  return result;
}

// Destination existence and concurrent snapshot checks belong to the caller
// and the database. This function never mutates the original meal or its recipe.
export function transferMealPortions(meal, source, destination, quantities) {
  const medium = count(quantities.medium);
  const small = count(quantities.small);
  const targetAddress = address(destination);
  const sourceKey = mealLocationKey(source);
  const targetKey = mealLocationKey(targetAddress);
  if (sourceKey === targetKey) throw new Error('Source and destination are identical');
  if (!medium && !small) throw new RangeError('Select at least one portion');
  const locations = readMealLocations(meal);
  const from = locations.find(entry => mealLocationKey(entry) === sourceKey);
  if (!from || medium > from.medium || small > from.small) {
    throw new RangeError('Insufficient portions at the source location');
  }
  from.medium -= medium;
  from.small -= small;
  const existing = locations.find(entry => mealLocationKey(entry) === targetKey);
  if (existing) {
    Object.assign(existing, targetAddress, {
      medium: existing.medium + medium, small: existing.small + small
    });
  } else {
    locations.push({ ...targetAddress, medium, small });
  }
  return withMealLocations(meal, locations);
}

// Automatic deductions first exhaust the preferred freezer, then the rest.
// Within each priority group, preserve the existing M-before-S policy.
// An explicit size selection is never silently replaced by the other size.
export function consumeMealPortions(meal, quantity, layouts = [], size) {
  const requested = count(quantity);
  if (size !== undefined && size !== 'M' && size !== 'S') {
    throw new TypeError('Invalid portion size');
  }
  const locations = readMealLocations(meal);
  const preferred = new Set(layouts.filter(layout => layout.preferred === true)
    .flatMap(layout => layout.compartments.map(box => box.id)));
  const groups = [
    locations.filter(entry => preferred.has(entry.box)),
    locations.filter(entry => !preferred.has(entry.box))
  ];
  const fields = size === 'M' ? ['medium'] : size === 'S' ? ['small'] : ['medium', 'small'];
  let remaining = requested;
  const deducted = [];
  for (const group of groups) {
    for (const field of fields) {
      for (const entry of group) {
        const amount = Math.min(remaining, entry[field]);
        if (!amount) continue;
        entry[field] -= amount;
        remaining -= amount;
        deducted.push({ ...address(entry), medium: field === 'medium' ? amount : 0,
          small: field === 'small' ? amount : 0 });
      }
    }
  }
  return { meal: withMealLocations(meal, locations), deducted, shortfall: remaining };
}

// Add newly stored portions to an explicit destination, or retain the primary
// address when no destination is supplied. Existing portions never move.
export function addMealLocations(meal, medium, small, destination = meal) {
  count(medium);
  count(small);
  const locations = readMealLocations(meal);
  if (!medium && !small) return withMealLocations(meal, locations);
  const targetAddress = address(destination);
  const targetKey = mealLocationKey(targetAddress);
  const existing = locations.find(entry => mealLocationKey(entry) === targetKey);
  if (existing) {
    Object.assign(existing, targetAddress, {
      medium: existing.medium + medium, small: existing.small + small
    });
  } else {
    locations.push({ ...targetAddress, medium, small });
  }
  return withMealLocations(meal, locations);
}

// Change only distribution fields; preserve all metadata and canonicalize a
// remaining single location (including removal of the obsolete array).
export function applyMealLocations(meal, next) {
  const { location, box, portions, small, portionLocations } = next;
  Object.assign(meal, { location, box, portions, small });
  if (portionLocations === undefined) delete meal.portionLocations;
  else meal.portionLocations = portionLocations;
}

// A total correction does not move food. Reductions consume the preferred
// location first, then other locations; increases go to the primary location.
export function resizeMealLocations(meal, medium, small, layouts = []) {
  count(medium);
  count(small);
  const beforeMedium = meal.portions - (meal.small ?? 0);
  const beforeSmall = meal.small ?? 0;
  let next = consumeMealPortions(meal, Math.max(0, beforeMedium - medium), layouts, 'M').meal;
  next = consumeMealPortions(next, Math.max(0, beforeSmall - small), layouts, 'S').meal;
  return addMealLocations(next, Math.max(0, medium - beforeMedium), Math.max(0, small - beforeSmall));
}
