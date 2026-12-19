import { fromRows, toRows } from './householdData.js';
import { fromNormalizedRows, toNormalizedRows } from './normalizedHousehold.js';

// The server contract, not the presence of particular rows, selects the codec.
// Empty households and partially downloaded snapshots must not infer a version.
function requireVersion(version) {
  if (version !== 1 && version !== 2) {
    throw new TypeError('Unsupported household storage contract');
  }
}

export function readStorageSnapshot(rows, householdId, version) {
  requireVersion(version);
  if (!householdId || !Array.isArray(rows) ||
      rows.some(row => row.household_id !== householdId)) {
    throw new TypeError('Invalid household snapshot scope');
  }
  return version === 2 ? fromNormalizedRows(rows, householdId) : fromRows(rows);
}

export function writeStorageSnapshot(data, householdId, client, version) {
  requireVersion(version);
  if (!householdId) throw new TypeError('Missing household scope');
  return version === 2
    ? toNormalizedRows(data, householdId, client)
    : toRows(data, householdId, client);
}
