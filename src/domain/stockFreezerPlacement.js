import { LOC_FREEZER } from '../constants/locations.js';
import { effectiveLocationId, legacyLocationId, legacyLocationName } from './legacyLocationSelection.js';

export const STOCK_FREEZER_OPTION = 'stock-placement:freezer';
const STOCK_FREEZER_CATEGORY_ID = 'cat:freezer-stock';
export const isFreezerBoxId = value => typeof value === 'string' && /^freezer-box:.+$/u.test(value);

export function stockFreezerBox(layouts, boxId) {
  if (!isFreezerBoxId(boxId)) return null;
  for (const layout of layouts) {
    const compartment = layout.compartments.find(box => box.id === boxId);
    if (compartment) return { layout, compartment };
  }
  return null;
}

export function stockPlacementOptions(locations, layouts) {
  return layouts.some(layout => layout.compartments.length > 0) && !locations.some(x => x.id === STOCK_FREEZER_OPTION)
    ? [...locations.map(location => location.name === LOC_FREEZER
      ? { ...location, name: 'Gefrierschrank (ohne Box)' } : location),
    { id: STOCK_FREEZER_OPTION, name: 'Tiefkühlfach (TK)' }]
    : locations;
}

export function stockPlacementForm(product, locations) {
  return {
    locationId: product.freezerBoxId ? STOCK_FREEZER_OPTION : legacyLocationId(locations, product.location),
    freezerBoxId: product.freezerBoxId || ''
  };
}

export function stockPlacementFromForm(form, categories, layouts, previous) {
  if (form.locationId === STOCK_FREEZER_OPTION) {
    if (!stockFreezerBox(layouts, form.freezerBoxId)) {
      throw Object.assign(new Error('Bitte eine vorhandene Box im Gefrierplan auswählen.'), { code: 'stockPlacementBox' });
    }
    return { location: LOC_FREEZER, freezerBoxId: form.freezerBoxId };
  }
  const id = previous ? form.locationId : effectiveLocationId(form.locationId, categories);
  return {
    location: legacyLocationName(categories, id),
    ...(previous?.freezerBoxId ? { freezerBoxId: '' } : {})
  };
}

export const hasStockInFreezerBoxes = (stock, ids) => stock.some(item => ids.has(item.freezerBoxId));

// A real storage location keeps existing receipt and shopping flows usable.
export function ensureLegacyStockFreezerCategory(categories) {
  const matches = categories.filter(category => category.name === LOC_FREEZER);
  if (matches.length > 1 || (!matches.length && categories.some(item => item.id === STOCK_FREEZER_CATEGORY_ID))) {
    throw new Error('Der Lagerort Gefrierschrank ist nicht eindeutig.');
  }
  if (!matches.length) categories.push({ id: STOCK_FREEZER_CATEGORY_ID, name: LOC_FREEZER });
}
