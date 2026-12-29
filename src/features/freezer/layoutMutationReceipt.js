import { replacedKitchenLocations } from '../inventory/kitchenAutoLocations.js';

// Confirm that the durable receipt can affect only the submitted plan and the
// preference switches explicitly implied by its exact household snapshot.
export function layoutMutationReceiptRecords(workflow, payload, receipt) {
  if (typeof receipt?.replayed !== 'boolean' || !Array.isArray(receipt.used) || receipt.used.length ||
      !Array.isArray(receipt.missing) || receipt.missing.length) {
    throw new Error('Invalid layout mutation receipt');
  }
  if (workflow === 'save_normalized_kitchen_layout') {
    return new Map([['kitchen-layout:household', 'kitchen_layout']]);
  }

  if (workflow === 'save_normalized_kitchen_layout_with_locations') {
    const expected = new Map([['kitchen-layout:household', 'kitchen_layout']]);
    const created = receipt.createdLocations;
    const deleted = receipt.deletedLocations;
    const candidates = new Map(payload.autoLocations.map(entry => [entry.locationId, entry.itemId]));
    const replacements = new Set(replacedKitchenLocations(payload.expected, payload.next).map(entry => entry.locationId));
    if (!Array.isArray(created) || !Array.isArray(deleted) || created.length !== candidates.size) {
      throw new Error('Invalid automatic kitchen location receipt');
    }
    for (const entry of created) {
      if (!entry || candidates.get(entry.locationId) !== entry.itemId || typeof entry.name !== 'string' || !entry.name.trim() ||
          expected.has(entry.locationId)) throw new Error('Unexpected created kitchen location');
      expected.set(entry.locationId, 'location');
    }
    for (const locationId of deleted) {
      if (!replacements.has(locationId) || expected.has(locationId)) throw new Error('Unexpected deleted kitchen location');
      expected.set(locationId, 'location');
    }
    return expected;
  }

  const { id, next, expectedLayouts } = payload;
  if (workflow !== 'mutate_normalized_freezer_layout' || receipt.layoutId !== id ||
      receipt.deleted !== (next === null) || !Array.isArray(expectedLayouts)) {
    throw new Error('Invalid freezer layout mutation receipt');
  }
  const records = new Map([[id, 'freezer_layout']]);
  for (const layout of expectedLayouts) {
    if (layout.id !== id && ((next?.preferred === true && layout.preferred === true) ||
        (next?.initialFreezing === true && layout.initialFreezing === true))) {
      records.set(layout.id, 'freezer_layout');
    }
  }
  return records;
}
