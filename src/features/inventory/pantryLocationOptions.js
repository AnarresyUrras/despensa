import { kitchenFurnitureName } from './kitchenPresentation.js';
import { LOC_FREEZER } from '../../constants/locations.js';
import { STOCK_FREEZER_OPTION, stockPlacementOptions } from '../../domain/stockFreezerPlacement.js';

// Derive display labels from the saved layout, never from furniture names as IDs.
export function pantryLocationOptions(locations, freezerLayouts, kitchenLayout, t) {
  const mapped = [], unmapped = [], freezer = [];
  const references = new Map();
  for (const wall of kitchenLayout?.walls ?? []) {
    for (const item of wall.furniture) {
      if (!item.locationId) continue;
      const entries = references.get(item.locationId) ?? [];
      entries.push(kitchenFurnitureName(wall.name, item.name));
      references.set(item.locationId, entries);
    }
  }
  for (const option of stockPlacementOptions(locations, freezerLayouts)) {
    const original = locations.find(location => location.id === option.id);
    if (option.id === STOCK_FREEZER_OPTION) {
      freezer.push({ ...option, name: t('inventory.location.freezerCompartment') });
    } else if (original?.name === LOC_FREEZER) {
      freezer.push(original === option ? option : { ...option, name: t('inventory.location.freezerWithoutBox') });
    } else if (references.has(option.id)) {
      mapped.push({ ...option, name: t('inventory.location.mappedName', {
        references: references.get(option.id).join('; '), name: option.name
      }) });
    } else {
      unmapped.push(option);
    }
  }
  return [
    { id: 'mapped', label: t('inventory.location.mapped'), options: mapped },
    { id: 'unmapped', label: t('inventory.location.unmapped'), options: unmapped },
    { id: 'freezer', label: t('inventory.location.freezerGroup'), options: freezer }
  ].filter(group => group.options.length);
}
