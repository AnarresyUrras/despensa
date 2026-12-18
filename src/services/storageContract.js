// The current client understands legacy rows only. This compatibility check
// is used by the optional startup gate, not permission to write;
// the database triggers remain authoritative even for old clients.
export function assessLegacyStorageContract(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !Number.isSafeInteger(value.version) || value.version < 1 ||
      typeof value.writesPaused !== 'boolean') {
    return { status: 'unavailable' };
  }
  if (value.version !== 1) return { status: 'unsupported', version: value.version };
  return { status: value.writesPaused ? 'paused' : 'ready', version: value.version };
}

export async function fetchHouseholdStorageContract(client, householdId) {
  if (typeof householdId !== 'string' || !householdId.trim()) return { status: 'unavailable' };
  try {
    const { data, error } = await client.rpc('get_household_storage_contract', { p_household_id: householdId });
    if (error) return { status: 'unavailable' };
    return assessLegacyStorageContract(data);
  } catch {
    // No readable contract is never evidence that a legacy write is safe.
    return { status: 'unavailable' };
  }
}
