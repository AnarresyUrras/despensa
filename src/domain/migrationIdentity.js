// Stable, opaque UUID-shaped IDs for migration planning. The household is the
// outer scope of household_items; the same legacy ID may exist in two households.
// A server migration must reproduce this exact namespace/encoding and verify collisions.
export async function deriveMigrationId(prefix, sourceKind, legacyId) {
  if (!['loc', 'product', 'retailer'].includes(prefix) ||
      typeof sourceKind !== 'string' || !sourceKind.trim() ||
      typeof legacyId !== 'string' || !legacyId.trim()) {
    throw new TypeError('Invalid migration identity');
  }
  const bytes = new TextEncoder().encode(JSON.stringify([
    'despensa-migration-v1', prefix === 'loc' ? 'location' : prefix, sourceKind, legacyId
  ]));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).slice(0, 16);
  digest[6] = (digest[6] & 15) | 128;
  digest[8] = (digest[8] & 63) | 128;
  const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  return prefix + '-' + [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16),
    hex.slice(16, 20), hex.slice(20)].join('-');
}

// The persisted ID namespace is shared by every row kind in a household.
// Optional arrays are included if the caller supplied them; deployment must
// check the complete server snapshot, including kinds introduced later.
export function collectLegacyRecordIds(snapshot) {
  const required = ['categories', 'stock', 'catalog'];
  const optional = [
    'freezerMeals', 'freezerLog', 'shopping', 'plan', 'purchases',
    'cooks', 'freezerLayouts', 'kitchenLayouts'
  ];
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    throw new TypeError('Invalid legacy snapshot');
  }
  const ids = new Set();
  for (const key of [...required, ...optional]) {
    const records = snapshot[key];
    if (records === undefined && optional.includes(key)) continue;
    if (!Array.isArray(records)) throw new TypeError('Missing or invalid legacy snapshot list: ' + key);
    for (const record of records) {
      if (!record || typeof record.id !== 'string' || !record.id.trim() || ids.has(record.id)) {
        throw new TypeError('Invalid or duplicate legacy record ID');
      }
      ids.add(record.id);
    }
  }
  return ids;
}
