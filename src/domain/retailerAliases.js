// Blank store names and the reserved "Andere" label have no retailer master record.
export function isGenericRetailerName(value) {
  const name = value.trim().toLowerCase();
  return name === '' || name === 'andere';
}

export function normalizeRetailerName(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError('Retailer name is required');
  }
  return value.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
}

export function resolveRetailer(retailers, name) {
  const key = normalizeRetailerName(name);
  const matches = retailers.filter(retailer =>
    [retailer.name, ...retailer.aliases].some(alias => normalizeRetailerName(alias) === key)
  );
  if (matches.length > 1) throw new RangeError('Ambiguous retailer alias');
  return matches[0] ?? null;
}

export function addRetailerAlias(retailers, retailerId, alias) {
  const retailer = retailers.find(item => item.id === retailerId);
  if (!retailer) throw new RangeError('Unknown retailer');
  const existing = resolveRetailer(retailers, alias);
  if (existing && existing.id !== retailerId) {
    throw new RangeError('Alias belongs to another retailer');
  }
  if (existing) return retailers;
  return retailers.map(item => item.id === retailerId
    ? { ...item, aliases: [...item.aliases, alias.trim()] }
    : item);
}
