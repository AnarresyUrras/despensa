import { LOC_PANTRY } from '../../constants/locations.js';
import { normName } from '../../utils/names.js';

export const defaultStock = (name, location = LOC_PANTRY) => ({
  id: crypto.randomUUID(),
  name,
  location,
  closed: 0,
  opened: 0,
  unit: 'Packungen',
  expiry: '',
  notes: '',
  min: 0,
  ean: '',
  packSize: null,
  packUnit: null,
  openedRemaining: null,
  remainingEstimated: false
});

// Zutat -> Vorratsprodukt (per ID oder gleichem Namen)
export function resolveStock(stock, ing) {
  return (
    stock.find(x => x.id === ing.stockId) ||
    (ing.name ? stock.find(x => normName(x.name) === normName(ing.name)) : undefined)
  );
}
