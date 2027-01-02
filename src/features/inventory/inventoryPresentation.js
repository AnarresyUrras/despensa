import { expiryStatus } from '../../utils/expiry.js';
import { selectByName } from '../../domain/householdSelectors.js';

export function getInventoryProductStatus(product) {
  const total = product.closed + product.opened;
  return {
    total,
    low: product.min > 0 && total < product.min,
    expiry: expiryStatus(product.expiry)
  };
}

// Keep the confirmed inventory untouched; this is only a presentation projection.
export function filterInventoryGroups(groups, { search, location, status, isEditing }) {
  const query = search.toLowerCase();
  const filtering = Boolean(query) || status !== 'all';
  let matchCount = 0;
  const visibleGroups = groups.flatMap(group => {
    const locationMatches = location === 'all' || location === `location:${group.cat.id}`;
    const matches = locationMatches ? selectByName(group.items, query).filter(product => {
      if (status === 'all') return true;
      if (status === 'opened') return product.opened > 0;
      const flags = getInventoryProductStatus(product);
      if (status === 'low') return flags.low;
      if (status === 'expiry') return Boolean(flags.expiry);
      return false;
    }) : [];
    matchCount += matches.length;
    const matchIds = new Set(matches.map(product => product.id));
    // Retain the same keyed editor even if a newly selected filter excludes it.
    const items = group.items.filter(product => matchIds.has(product.id) || isEditing(product.id));
    if (!items.length && (!locationMatches || filtering)) return [];
    return [{ ...group, items, matchCount: matches.length }];
  });
  return { visibleGroups, matchCount };
}

// The cabinet search is local to the selected location; keep any open editor
// visible and preserve exact stock identity. Accent-insensitive name matching.
export function filterCabinetProducts(items, query, isEditing, locale) {
  const nameKey = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
  const needle = nameKey(query);
  const matches = items.filter(item => nameKey(item.name).includes(needle));
  const ids = new Set(matches.map(item => item.id));
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
  const visible = items.filter(item => ids.has(item.id) || isEditing(item.id));
  visible.sort((a, b) => collator.compare(a.name, b.name) || String(a.id).localeCompare(String(b.id)));
  return { items: visible, matchCount: matches.length };
}
