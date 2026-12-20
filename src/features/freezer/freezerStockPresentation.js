import { getAvailableQuantity } from '../../domain/stockPackageRules.js';

export const freezerStockPackageCount = product => (Number(product.closed) || 0) + (Number(product.opened) || 0);
export const freezerStockCountLabel = count => `${count} ${count === 1 ? 'Zutat' : 'Zutaten'}`;

export function freezerStockAmount(product) {
  const available = getAvailableQuantity(product);
  const packages = freezerStockPackageCount(product);
  if (available.status === 'known' && ['g', 'ml', 'Stk'].includes(available.unit)) {
    const amount = available.quantity.toLocaleString('de-DE', { maximumFractionDigits: 2 });
    return `${available.estimated ? 'ca. ' : ''}${amount} ${available.unit}`;
  }
  return `${packages} ${packages === 1 ? 'Packung' : 'Packungen'}`;
}

export function selectFreezerInventoryStock(stock, { search, status, category, sort }) {
  const query = search.toLocaleLowerCase('de-DE');
  // Meal categories do not apply to measured inventory records.
  if (category) return [];
  const matches = stock.filter(product => Boolean(product.freezerBoxId) &&
    product.name.toLocaleLowerCase('de-DE').includes(query) &&
    (status === 'all' || (status === 'in' ? freezerStockPackageCount(product) > 0 : freezerStockPackageCount(product) <= 0)));
  return sort === 'name' ? matches.sort((a, b) => a.name.localeCompare(b.name, 'de')) : matches;
}
