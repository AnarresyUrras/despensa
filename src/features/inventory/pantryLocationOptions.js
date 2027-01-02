import { kitchenFurnitureName, groupKitchenLocationOptions } from '../../domain/kitchenLocationPresentation.js';
import { alphabetical } from '../../utils/alphabetical.js';
import { LOC_FREEZER } from '../../constants/locations.js';
import { STOCK_FREEZER_OPTION, stockPlacementOptions } from '../../domain/stockFreezerPlacement.js';

// Derive display labels from the saved layout, never from furniture names as IDs.
export function pantryLocationOptions(locations, freezerLayouts, kitchenLayout, t, locale = 'de') {
  const pantry = [], freezer = [];
  const references = new Map();
  for (const wall of kitchenLayout?.walls ?? []) {
    for (const item of wall.furniture ?? []) {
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
    } else {
      pantry.push(option);
    }
  }
  const byId = new Map(pantry.map(option => [option.id, option]));
  const groups = groupKitchenLocationOptions(pantry, kitchenLayout, t('inventory.location.unmapped'), locale)
    .map(group => ({
      id: group.id === 'other' ? 'unmapped' : `wall:${group.id}`,
      label: group.label,
      options: alphabetical(group.options.map(({ id }) => {
        const option = byId.get(id);
        if (!references.has(id)) return option;
        const name = t('inventory.location.mappedName', {
          references: references.get(id).join('; '), name: option.name
        });
        // Keep the canonical alias visible as in the original manual selector.
        return option.displayName ? { ...option, name, displayName: name } : { ...option, name };
      }), locale, option => option.displayName ?? option.name, option => option.id)
    }));
  if (freezer.length) groups.push({ id: 'freezer', label: t('inventory.location.freezerGroup'), options: freezer });
  return groups;
}
