// Presentation order for the two recipe ingredient pickers only.
// Matching, stock allocation and recommendation ranking keep their own order.
export function ingredientStockOrder(locale) {
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  const compare = (a, b) => collator.compare(String(a ?? ''), String(b ?? ''));
  return (a, b, locationA = a.displayLocation ?? a.location, locationB = b.displayLocation ?? b.location) =>
    compare(a.name, b.name) || compare(locationA, locationB) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
