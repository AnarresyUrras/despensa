// Fixed SQL literals from create_normalized_manual_stock. Exact matching only;
// no name, barcode, location ID, server text, detail or hint is persisted.
const reasonCodes = new Map([
  ['Product name or barcode already exists', 'MANUAL_STOCK_DUPLICATE'],
  ['Selected location changed', 'MANUAL_STOCK_LOCATION_CHANGED'],
  ['Selected box is not in this freezer', 'MANUAL_STOCK_FREEZER_BOX_CHANGED'],
  ['Ambiguous freezer location', 'MANUAL_STOCK_FREEZER_AMBIGUOUS']
]);
const messageKeys = new Map([
  ['MANUAL_STOCK_DUPLICATE', 'sync.review.manualStockDuplicate'],
  ['MANUAL_STOCK_LOCATION_CHANGED', 'sync.review.manualStockLocationChanged'],
  ['MANUAL_STOCK_FREEZER_BOX_CHANGED', 'sync.review.manualStockFreezerBoxChanged'],
  ['MANUAL_STOCK_FREEZER_AMBIGUOUS', 'sync.review.manualStockFreezerAmbiguous']
]);

function firstManualCreate(record) {
  return record?.payload?.rpc === 'create_normalized_manual_stock' &&
    record.attempts === 1 && !record.receipt;
}

// The executor already drops raw SQL diagnostics from normalized RPC errors.
// Translate before that boundary and pass only a fixed code to the lifecycle.
export function sanitizeManualStockConflict(record, error) {
  if (!firstManualCreate(record) || record.status !== 'processing' ||
      record.revision !== 1 || error?.code !== 'PT409') return {};
  const reason = reasonCodes.get(error.message);
  return reason ? { manualStockConflict: reason } : {};
}

export function manualStockFailureCode(record, error) {
  if (!firstManualCreate(record) || record.status !== 'processing' ||
      record.revision !== 1 || error?.code !== 'PT409' ||
      !messageKeys.has(error?.manualStockConflict)) return null;
  return error.manualStockConflict;
}

// Old queue records (CONFLICT), later rejection after uncertain delivery and
// other workflows retain the generic existing explanation and resolution.
export function conflictMessageKey(record) {
  if (firstManualCreate(record) && record.status === 'conflict' &&
      record.revision === 2 && record.failure?.kind === 'conflict') {
    return messageKeys.get(record.failure.code) ?? 'sync.review.conflict';
  }
  return 'sync.review.conflict';
}
