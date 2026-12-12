import { requireId, requireCount, optionalDate } from './batchValidation.js';

// Pure domain rules. Callers must supply stable IDs and explicit dates;
// this module never writes household data or generates migration identities.
function optionalLocation(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError('Invalid storage location');
  }
  return value;
}

export function createCookedBatch({
  id, recipeId, medium, small, preparedOn, frozenOn, location, box = ''
}) {
  requireId(id);
  requireId(recipeId);
  if (id === recipeId) throw new RangeError('Batch ID collides with recipe ID');
  requireCount(medium);
  requireCount(small);
  if (!Number.isSafeInteger(medium + small) || medium + small === 0) {
    throw new RangeError('Invalid total portion count');
  }
  if (typeof box !== 'string') throw new TypeError('Invalid storage box');
  return {
    id, recipeId, medium, small,
    preparedOn: optionalDate(preparedOn), frozenOn: optionalDate(frozenOn),
    location: optionalLocation(location), box
  };
}

// A legacy record represents one recipe and at most one physical batch.
// Household-wide ID collisions, references and migration snapshots are checked
// by the migration orchestrator before any converted records are persisted.
export function convertLegacyMeal(meal, batchId) {
  const {
    id, portions, small = 0, date, location, box, frozenOn,
    ...metadata
  } = structuredClone(meal);
  const recipeId = requireId(Number.isSafeInteger(id) ? String(id) : id);
  requireCount(portions);
  requireCount(small);
  if (small > portions) throw new RangeError('Invalid legacy portion counts');
  const recipe = { ...metadata, id: recipeId };
  const batch = portions === 0 ? null : createCookedBatch({
    id: batchId, recipeId, medium: portions - small, small,
    preparedOn: date, frozenOn, location, box: box ?? ''
  });
  return { recipe, batch };
}

export function appendCookedBatch(batches, input) {
  const batch = createCookedBatch(input);
  if (batches.some(existing => existing.id === batch.id)) {
    throw new RangeError('Duplicate cooked batch identifier');
  }
  return [...batches, batch];
}
