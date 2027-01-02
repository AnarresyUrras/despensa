import { alphabetical } from '../../utils/alphabetical.js';
import { freezerLocaleDefaults, freezerQuantity } from './freezerLocale.js';
import { getAvailableQuantity } from '../../domain/stockPackageRules.js';

export const freezerStockPackageCount = product => (Number(product.closed) || 0) + (Number(product.opened) || 0);
export const freezerStockCountLabel = (count, { t, formats } = freezerLocaleDefaults) =>
  t('freezer.item.ingredientCount', { count, formattedCount: freezerQuantity(formats, count) });

export function freezerStockAmount(product, { t, formats } = freezerLocaleDefaults) {
  const available = getAvailableQuantity(product);
  const packages = freezerStockPackageCount(product);
  if (available.status === 'known' && ['g', 'ml', 'Stk'].includes(available.unit)) {
    const amount = formats.formatNumber(available.quantity, { maximumFractionDigits: 2 });
    return t(available.estimated ? 'freezer.item.estimatedAmount' : 'freezer.item.amount', { amount, unit: available.unit });
  }
  return t('freezer.item.packageCount', { count: packages, formattedCount: freezerQuantity(formats, packages) });
}

export function selectFreezerInventoryStock(stock, { search, status, category, sort, locale }) {
  const query = search.toLocaleLowerCase('de-DE');
  // Meal categories do not apply to measured inventory records.
  if (category) return [];
  const matches = stock.filter(product => Boolean(product.freezerBoxId) &&
    product.name.toLocaleLowerCase('de-DE').includes(query) &&
    (status === 'all' || (status === 'in' ? freezerStockPackageCount(product) > 0 : freezerStockPackageCount(product) <= 0)));
  return sort === 'name' ? alphabetical(matches, locale) : matches;
}
