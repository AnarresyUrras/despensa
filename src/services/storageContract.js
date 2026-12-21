// The current client understands legacy rows only. This compatibility check
// is used by the optional startup gate, not permission to write;
// the database triggers remain authoritative even for old clients.
export function assessLegacyStorageContract(value) {
  return assessStorageContract(value, [1]);
}

// Callers opt in only after their entire read/write path supports the version.
export function assessStorageContract(value, supportedVersions = [1]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !Number.isSafeInteger(value.version) || value.version < 1 ||
      typeof value.writesPaused !== 'boolean') {
    return { status: 'unavailable' };
  }
  if (!supportedVersions.includes(value.version)) return { status: 'unsupported', version: value.version };
  return { status: value.writesPaused ? 'paused' : 'ready', version: value.version };
}

export async function fetchHouseholdStorageContract(client, householdId, supportedVersions = [1], { signal } = {}) {
  if (typeof householdId !== 'string' || !householdId.trim()) return { status: 'unavailable' };
  try {
    const query = client.rpc('get_household_storage_contract', { p_household_id: householdId });
    const { data, error } = await (signal ? query.abortSignal(signal) : query);
    if (error) return { status: 'unavailable' };
    return assessStorageContract(data, supportedVersions);
  } catch {
    // No readable contract is never evidence that a legacy write is safe.
    return { status: 'unavailable' };
  }
}
