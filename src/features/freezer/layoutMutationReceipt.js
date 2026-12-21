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
