import { parseReceipt } from './receiptParser.js';

const itemKey = item => JSON.stringify([item.description, item.kind, item.amountCents,
  item.quantity, item.unit, item.unitPriceCents]);

function retainsItems(original, candidate) {
  const counts = new Map();
  for (const item of candidate.items) {
    const key = itemKey(item);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const item of original.items) {
    const key = itemKey(item);
    const count = counts.get(key) ?? 0;
    if (count === 0) return false;
    counts.set(key, count - 1);
  }
  return true;
}

// A deliberately narrow first selection rule. Matching arithmetic alone is
// not proof of correct OCR; all fields still require receipt review.
function parseSpatialReceipt({ text, spatialText }, options) {
  const original = parseReceipt(text, options);
  if (!spatialText || original.reconciled || original.totalCents === null ||
      original.taxTotalSuggestionCents != null || original.paymentTotalSuggestionCents != null) return original;
  const candidate = parseReceipt(spatialText, options);
  if (!candidate.reconciled || candidate.totalCents !== original.totalCents ||
      (original.retailer !== null && candidate.retailer !== original.retailer) ||
      (original.date !== null && candidate.date !== original.date) ||
      candidate.items.length <= original.items.length || !retainsItems(original, candidate)) return original;
  return { ...candidate, rawText: original.rawText, spatialText };
}

// A numeric retry is independent evidence, not an accepted correction.
export function parseReceiptOcr(input, options) {
  const original = parseSpatialReceipt(input, options);
  if (original.totalEvidenceConflict || original.totalCents !== null || !input.numericTotalText || original.taxTotalSuggestionCents != null || original.paymentTotalSuggestionCents != null) return original;
  const candidate = parseReceipt(input.numericTotalText, options);
  if (!Number.isSafeInteger(candidate.totalCents) || candidate.totalCents <= 0 ||
      candidate.taxTotalSuggestionCents != null || candidate.paymentTotalSuggestionCents != null || candidate.retailer !== original.retailer ||
      candidate.date !== original.date || candidate.items.length !== original.items.length ||
      !retainsItems(original, candidate)) return original;
  return { ...original, numericTotalSuggestionCents: candidate.totalCents };
}

const MIN_CONFIDENCE_GAIN = 5;
const MIN_TEXT_RETENTION = 0.8;
const known = value => value !== null && value !== undefined;
const evidenceFields = ['retailer', 'date', 'totalCents'];

// A reliable-looking OCR confidence is not evidence that a receipt balances.
// A located damaged total has its own bounded numeric retry in the service.
export function needsReceiptOcrRetry(receipt, hasNumericRegion) {
  return receipt.items.length === 0 || (known(receipt.totalCents) && !receipt.reconciled) ||
    (!known(receipt.totalCents) && known(receipt.retailer) && known(receipt.date) &&
      !hasNumericRegion && !known(receipt.taxTotalSuggestionCents));
}

// Compare whole candidates, never splice fields from unrelated passes. Known
// fields and the multiset of recognized lines are protected when the original
// has receipt-level evidence. A conflict stays in the editable review.
export function shouldPreferReceiptOcr(original, enhanced) {
  if (!enhanced.result.text) return false;
  if (!original.result.text) return true;
  const before = original.receipt;
  const after = enhanced.receipt;
  if (evidenceFields.some(key => known(before[key]) && before[key] !== after[key])) return false;
  if (before.reconciled && !after.reconciled) return false;
  if (before.items.length > 0 && after.items.length === 0) return false;
  if (!before.totalEvidenceConflict && after.totalEvidenceConflict) return false;
  if (known(before.taxTotalSuggestionCents) &&
      before.taxTotalSuggestionCents !== after.taxTotalSuggestionCents &&
      !(after.reconciled && after.totalCents === before.taxTotalSuggestionCents)) return false;
  if (known(after.taxTotalSuggestionCents) && after.taxTotalSuggestionCents !== before.taxTotalSuggestionCents &&
      known(before.totalCents)) return false;

  if (known(before.paymentTotalSuggestionCents) &&
      before.paymentTotalSuggestionCents !== after.paymentTotalSuggestionCents &&
      !(after.reconciled && after.totalCents === before.paymentTotalSuggestionCents)) return false;
  if (known(after.paymentTotalSuggestionCents) && known(before.totalCents) &&
      after.paymentTotalSuggestionCents !== before.totalCents) return false;
  const anchored = evidenceFields.some(key => known(before[key])) || known(before.taxTotalSuggestionCents) ||
    known(before.paymentTotalSuggestionCents);
  const retains = retainsItems(before, after);
  if (anchored && !retains) return false;
  if (anchored && after.items.length !== before.items.length &&
      (before.reconciled || !after.reconciled)) return false;
  if ((!before.reconciled && after.reconciled) ||
      (retains && evidenceFields.some(key => !known(before[key]) && known(after[key])))) {
    return true;
  }
  // A product-bearing draft is more useful than header-only OCR. Keep all
  // evidence checks above; the user must still verify every proposed item.
  if (before.items.length === 0 && after.items.length > 0) return true;
  // More unverified lines alone are not evidence of an improved receipt.
  return enhanced.result.confidence >= original.result.confidence + MIN_CONFIDENCE_GAIN &&
    enhanced.result.text.length >= original.result.text.length * MIN_TEXT_RETENTION;
}
